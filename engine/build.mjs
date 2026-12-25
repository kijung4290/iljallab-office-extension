/**
 * 이음오피스의 엑셀 엔진(Rust)을 브라우저에서 돌 수 있는 WASM으로 만듭니다.
 *
 *   node engine/build.mjs <이음오피스 v0.13.4 소스 폴더>
 *
 * Rust와 wasm32-wasip1 타깃이 필요합니다. 결과는 engine/xlsx-engine.wasm에 저장하고 저장소에 함께 올립니다.
 * 브라우저 WASM에는 스레드와 표준 입력 대기가 없으므로 두 가지만 바꿉니다.
 *  - 시트 색인과 수식 재계산을 별도 스레드 대신 그 자리에서 실행합니다.
 *  - 표준 입력을 읽는 main 대신, 요청 한 줄을 받는 sidecar_request 함수를 내보냅니다.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const source = process.argv[2];
if (!source) throw new Error('이음오피스 소스 폴더를 적어 주세요. 예: node engine/build.mjs ../ieumoffice');
const crate = join(resolve(source), 'apps/sheets/native/xlsx-engine');
const work = join(here, 'work');

function swap(text, from, to, label) {
  if (text.split(from).length !== 2) throw new Error(`엔진 소스에서 바꿀 곳을 찾지 못했습니다: ${label}`);
  return text.replace(from, () => to);
}
function swapBetween(text, start, end, to, label) {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error(`엔진 소스에서 바꿀 곳을 찾지 못했습니다: ${label}`);
  return text.slice(0, a) + to + text.slice(b);
}

await mkdir(work, { recursive: true });
await rm(join(work, 'src'), { recursive: true, force: true });
await cp(join(crate, 'src'), join(work, 'src'), { recursive: true });
await copyFile(join(crate, 'Cargo.lock'), join(work, 'Cargo.lock'));

let manifest = await readFile(join(crate, 'Cargo.toml'), 'utf8');
manifest += '\n[lib]\nname = "xlsx_sidecar"\ncrate-type = ["rlib"]\n'
  + '\n[[example]]\nname = "engine"\npath = "src/engine.rs"\ncrate-type = ["cdylib"]\n'
  + '\n[profile.release]\nopt-level = 3\nlto = true\ncodegen-units = 1\npanic = "abort"\nstrip = true\n';
manifest = manifest.replace('[package]\n', '[package]\nautobins = false\n');
await writeFile(join(work, 'Cargo.toml'), manifest);

let lib = await readFile(join(work, 'src/lib.rs'), 'utf8');
lib = swap(lib, 'let handle = thread::Builder::new()\n            .name(format!("xlsx-index-{sheet_index}"))\n            .spawn(move || {',
  'let handle = run_inline(move || {', '시트 색인 스레드');
lib += `
/// 스레드가 없는 환경에서 작업을 그 자리에서 끝냅니다.
struct Finished;
impl Finished {
    fn join(self) -> Result<(), ()> {
        Ok(())
    }
}
fn run_inline(job: impl FnOnce()) -> Result<Finished, std::io::Error> {
    job();
    Ok(Finished)
}
`;
lib = swap(lib, 'Option<JoinHandle<()>>', 'Option<Finished>', 'JoinHandle 형식');
lib = swap(lib, 'use std::thread::{self, JoinHandle};\n', '', 'thread 가져오기');
// WASI에는 임시 폴더 개념이 없어 temp_dir()이 멈춥니다. 가상 파일시스템의 /tmp를 씁니다.
lib = swap(lib, 'std::env::temp_dir()', 'PathBuf::from("/tmp")', '임시 폴더');
await writeFile(join(work, 'src/lib.rs'), lib);

let main = await readFile(join(work, 'src/main.rs'), 'utf8');
main = swapBetween(main, '        let spawned = thread::Builder::new()\n            .name("xlsx-recalc".into())', '    }\n}\n\n/// Request ids cancelled',
  `        let _ = reply_id;
        let response = worker.run(request_id, &path, &edits, &reads, report_stale);
        worker.busy.store(false, Ordering::Release);
        let _ = write_response(&output, &response);
        None
`, '재계산 스레드');
main = swapBetween(main, 'fn main() {', '#[cfg(test)]\nfn handle_line(', `struct Engine {
    output: SharedOutput,
    sessions: WorkbookSessions,
    recalc: RecalcWorker,
    cancelled: CancelledRequests,
    in_flight: InFlightRequest,
}

thread_local! {
    static ENGINE: std::cell::RefCell<Option<Engine>> = const { std::cell::RefCell::new(None) };
}

#[unsafe(no_mangle)]
pub extern "C" fn sidecar_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// 요청 한 줄(JSON)을 처리하고 응답을 표준 출력에 한 줄로 씁니다. 넘겨받은 메모리는 여기서 해제합니다.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sidecar_request(ptr: *mut u8, len: usize) {
    let line = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) };
    ENGINE.with_borrow_mut(|slot| {
        let engine = slot.get_or_insert_with(|| Engine {
            output: Arc::new(Mutex::new(BufWriter::new(io::stdout()))),
            sessions: WorkbookSessions::new(),
            recalc: RecalcWorker::new(),
            cancelled: CancelledRequests::new(),
            in_flight: InFlightRequest::new(),
        });
        let response = match serde_json::from_slice::<Request>(&line) {
            Ok(request) => {
                engine.in_flight.begin(&request.request_id);
                handle_request(
                    request,
                    &mut engine.sessions,
                    &engine.recalc,
                    &engine.cancelled,
                    &engine.in_flight,
                    &engine.output,
                )
            }
            Err(error) => Some(Response::failure(
                String::new(),
                "invalid_json",
                format!("Invalid sidecar request: {error}"),
            )),
        };
        if let Some(response) = response {
            let _ = write_response(&engine.output, &response);
        }
    });
}

`, 'main 함수');
await writeFile(join(work, 'src/engine.rs'), main);
await rm(join(work, 'src/main.rs'));

execFileSync(process.env.CARGO || 'cargo', ['build', '--release', '--locked', '--target', 'wasm32-wasip1', '--example', 'engine'], { cwd: work, stdio: 'inherit' });
await copyFile(join(work, 'target/wasm32-wasip1/release/examples/engine.wasm'), join(here, 'xlsx-engine.wasm'));
console.log('engine/xlsx-engine.wasm 을 만들었습니다.');
