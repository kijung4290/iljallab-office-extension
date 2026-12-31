/**
 * 확장프로그램을 dist/에 만듭니다.
 *
 *   npm run build -- [일잘랩오피스 설치 폴더]
 *
 * 편집기 화면과 main 모듈은 설치된 일잘랩오피스에서 가져옵니다. 화면은 그대로 쓰고, main 모듈은 Worker에서 돌도록 묶습니다.
 */
import { build, transform } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const app = resolve(process.argv[2] ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'local-document-editor'));
const resources = join(app, 'resources');
const modules = join(resources, 'modules');
const dist = join(project, 'dist');
const shims = join(project, 'src', 'worker', 'shims');
if (!existsSync(modules)) throw new Error(`일잘랩오피스를 찾지 못했습니다. 설치 폴더를 적어 주세요. (${app})`);

function swap(text, from, to, label) {
  if (text.split(from).length !== 2) throw new Error(`편집기 모듈에서 바꿀 곳을 찾지 못했습니다. 일잘랩오피스 버전을 확인해 주세요. (${label})`);
  return text.replace(from, () => to);
}

/** 편집기마다 main 모듈에서 고칠 곳과 필요한 파일입니다. */
const editors = {
  hwp: {
    patch(main) {
      main = swap(main, 'return targetExists && !written.has(target);', 'return targetExists && !written.has(target) && self.__document.local && target === self.__document.path;', '원본 보관 조건');
      main = swap(main, 'return `${path}.bak`;', "return path.replace(/(\\.[^.]+)$/, ' (원본)$1');", '원본 이름');
      // 브라우저에는 PDF로 바로 인쇄하는 기능이 없어 인쇄 창에서 'PDF로 저장'을 고르게 합니다.
      main = swap(main, 'const target = given ?? await pickPdfTarget(e.sender);', 'await printJobToPrinter(printJob, printWindow); return { ok: true };', 'PDF 내보내기');
      // 앱은 쪽을 PDF로 만들어 배치한 뒤 인쇄합니다. 여기서는 쪽 그대로 크롬 인쇄 창에 보내고, 배치와 매수는 그 창에서 고릅니다.
      for (const channel of ['print', 'save']) {
        const head = `ipc.handle(channels.${channel}, async (event, raw) => {\n`;
        main = swap(main, head, `${head}    return withJob(event, async () => {
      await printJobToPrinter({ ...parseRequest(raw).editor, mode: "print" }, printWindow);
      return { ok: true };
    });\n`, `미리보기 ${channel}`);
      }
      return main;
    },
    files: ['wasm/print_layout_bg.wasm'],
  },
  pdf: {
    patch: (main) => swap(main, 'startPdfStandalone();\nexports', `self.__menu = async (action) => {
  if (action !== "save-as") return;
  const contents = electron.webContents.fromId(1);
  const picked = await electron.dialog.showSaveDialog({ defaultPath: self.__document.path, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!picked.canceled) await requestPdfSaveAs(contents, picked.filePath);
};
startPdfStandalone();
exports`, '시작 코드'),
    files: ['wasm/pdfium.wasm', 'wasm/hb-subset.wasm', 'wasm/qpdf.wasm', 'wasm/print_layout_bg.wasm'],
    // PDF 글자를 고칠 때 넣을 한글 글꼴입니다. 모두 OFL입니다.
    fonts: ['Pretendard-Regular.otf', 'Pretendard-Bold.otf', 'GowunDodum-Regular.ttf', 'GowunBatang-Regular.ttf', 'GowunBatang-Bold.ttf'],
  },
  sheets: {
    patch(main) {
      main = swap(main, 'startSheetsStandalone();\nexports', 'queuedWorkbookPaths.set(1, self.__document.path);\nself.__menu = sendSheetsMenuAction;\nstartSheetsStandalone();\nexports', '시작 코드');
      main = swap(main, 'async function exportPdf(event, request, presetPath) {', 'async function exportPdf(event, request, presetPath) {\n  await printWorkbook(event, request);\n  return { canceled: true };', 'PDF 내보내기');
      return main;
    },
    files: ['wasm/print_layout_bg.wasm'],
  },
};

const shimNames = { fs: 'fs', 'fs/promises': 'fs-promises', path: 'path', 'path/posix': 'path', os: 'os', url: 'url', util: 'util', crypto: 'crypto', module: 'module', readline: 'readline', net: 'net', zlib: 'zlib', child_process: 'child_process', electron: 'electron', process: 'process' };
const packages = { buffer: 'buffer/', events: 'events/', stream: 'stream-browserify', string_decoder: 'string_decoder/', assert: 'assert/' };
const nodeShims = {
  name: 'node-shims',
  setup(builder) {
    const builtins = new Set([...builtinModules, 'electron']);
    builder.onResolve({ filter: /^(node:)?[a-z_]+(\/[a-z_/]+)?$/ }, async ({ path, importer }) => {
      const name = path.replace(/^node:/, '');
      if (!builtins.has(name)) return undefined;
      if (shimNames[name]) return { path: join(shims, name === 'process' ? 'process.mjs' : `${shimNames[name]}.js`) };
      if (packages[name]) return builder.resolve(packages[name], { resolveDir: project, kind: 'require-call' });
      if (name === 'timers') return { path: 'timers', namespace: 'timers' };
      return { path: join(shims, 'stub.js'), pluginData: importer };
    });
    builder.onLoad({ filter: /.*/, namespace: 'timers' }, () => ({ contents: 'module.exports = { setTimeout: (...a) => setTimeout(...a), clearTimeout: (i) => clearTimeout(i), setInterval: (...a) => setInterval(...a), clearInterval: (i) => clearInterval(i), setImmediate: (f, ...a) => setTimeout(f, 0, ...a), clearImmediate: (i) => clearTimeout(i) };' }));
    // undici(프록시용 HTTP 클라이언트)와 한글 엔진 사본은 확장프로그램에서 쓰지 않습니다.
    builder.onResolve({ filter: /^\.\/(index-(D2L-LUW1|Cm6vwHF5)|rhwp-|ppt-|pdf\.worker-|pdf-B6l8FRA5)/ }, () => ({ path: join(shims, 'stub.js') }));
  },
};
const common = { bundle: true, format: 'iife', target: 'chrome122', logLevel: 'error', legalComments: 'none', absWorkingDir: project, charset: 'utf8' };

/**
 * 크롬 웹 스토어 심사에서 읽을 수 있게, 편집기 화면의 압축된 코드를 풉니다.
 * PDF 워커는 압축하지 않은 공식 pdf.js로 바꾸고, 나머지는 줄을 펼칩니다. (v0.5.0이 압축된 PDF 워커 때문에 거절됐습니다.)
 */
async function makeReadable(folder) {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name));
  const version = (text) => /pdfjsVersion = ([\d.]+)/.exec(text)?.[1];
  for (const path of files) {
    const name = basename(path);
    const text = await readFile(path, 'utf8');
    if (/^pdf\.worker\.min\b/.test(name)) {
      const source = await readFile(join(project, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'), 'utf8');
      if (!version(text) || version(source) !== version(text)) throw new Error(`pdf.js 버전이 편집기와 다릅니다. npm install -D -E pdfjs-dist@${version(text)}을 실행해 주세요.`);
      const next = `pdf.worker${extname(name)}`;
      let used = 0;
      for (const other of files) {
        if (other === path) continue;
        const code = await readFile(other, 'utf8');
        if (!code.includes(name)) continue;
        await writeFile(other, code.replaceAll(name, next));
        used += 1;
      }
      if (!used) throw new Error('PDF 워커를 부르는 곳을 찾지 못했습니다.');
      await writeFile(join(dirname(path), next), source);
      await rm(path);
    } else if (text.length / text.split('\n').length > 200) {
      const { code } = await transform(text, { loader: 'js', charset: 'utf8', legalComments: 'inline' });
      await writeFile(path, code);
    }
  }
}

async function buildEditor(name, { patch, files, fonts = [] }) {
  const source = join(modules, name);
  const main = join(source, 'main', 'index.js');
  await build({
    ...common,
    entryPoints: [join(project, 'src/worker/main.js')],
    outfile: join(dist, `main-${name}.js`),
    keepNames: true,
    inject: [join(shims, 'globals.mjs')],
    define: { __dirname: '"/app/out/main"', __filename: '"/app/out/main/index.js"' },
    nodePaths: [join(project, 'node_modules')],
    plugins: [{
      name: 'editor-main',
      setup(builder) {
        builder.onResolve({ filter: /^EDITOR_MAIN$/ }, () => ({ path: main }));
        builder.onLoad({ filter: /[\\/]main[\\/]index\.js$/ }, async ({ path }) => {
          if (path !== main) return undefined;
          const text = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
          return { contents: patch(swap(text, 'let uiLang = "zh";', 'let uiLang = "ko";', '화면 언어')), loader: 'js' };
        });
      },
    }, nodeShims],
  });
  await build({
    ...common,
    entryPoints: [join(source, 'preload', 'index.js')],
    outfile: join(dist, 'editors', name, 'preload.js'),
    alias: { electron: join(project, 'src/page/electron-renderer.js') },
    define: { 'process.env.GENOFFICE_DEBUG_HOOKS': '""', 'process.platform': '"win32"', 'process.env': '{}', 'process.versions': '{}', 'process.argv': '[]' },
  });

  const target = join(dist, 'editors', name);
  await cp(join(source, 'renderer'), target, { recursive: true, filter: (path) => !path.endsWith('.d.ts') });
  // 앱 전용 주소를 확장프로그램 주소로 바꿉니다. 글꼴 파일과, 한글 편집기가 허용하는 주소 목록에 있습니다.
  for (const folder of ['assets', 'studio/assets']) {
    if (!existsSync(join(target, folder))) continue;
    for (const entry of await readdir(join(target, folder))) {
      if (!/\.(js|css)$/.test(entry)) continue;
      const path = join(target, folder, entry);
      const text = await readFile(path, 'utf8');
      let next = text;
      if (next.includes('genoffice-app:')) next = next.replaceAll('genoffice-app://ui-fonts/', '/fonts/').replaceAll('genoffice-app:', 'chrome-extension:');
      if (entry.endsWith('.css') && next.includes('anchors-visible')) next = next.replace(/position-visibility\s*:\s*anchors-visible/g, 'position-visibility:anchor-visible');
      if (next !== text) await writeFile(path, next);
    }
  }
  await makeReadable(target);
  const page = join(target, 'index.html');
  let html = (await readFile(page, 'utf8')).replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<html lang="[^"]*"/, '<html lang="ko"');
  html = swap(html, '<script type="module"', '<link rel="stylesheet" href="/editor.css">\n    <script src="/frame-keys.js"></script>\n    <script src="./preload.js"></script>\n    <script type="module"', `${name} 화면`);
  await writeFile(page, html);
  if (name === 'hwp') {
    const studio = join(target, 'studio', 'index.html');
    await writeFile(studio, swap(await readFile(studio, 'utf8'), '<script src="./theme-init.js"></script>', '<script src="/frame-keys.js"></script>\n  <script src="./theme-init.js"></script>', '한글 편집기 화면'));
  }

  const list = [];
  for (const file of files) {
    await cp(join(resources, file), join(dist, file));
    list.push([`/app/resources/${file}`, file]);
  }
  for (const font of fonts) {
    await cp(join(resources, 'template-fonts', font), join(dist, 'fonts', font));
    list.push([`/usr/share/fonts/${font}`, `fonts/${font}`]);
  }
  return [name, list];
}

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'licenses'), { recursive: true });
await cp(join(project, 'static'), dist, { recursive: true });
const [lists] = await Promise.all([
  Promise.all(Object.entries(editors).map(([name, options]) => buildEditor(name, options))),
  build({
    ...common, format: 'esm', outdir: dist,
    entryPoints: {
      background: join(project, 'src/background/index.js'),
      popup: join(project, 'src/popup/popup.js'),
      view: join(project, 'src/page/view.js'),
      doc: join(project, 'src/page/doc.js'),
      team: join(project, 'src/page/team-options.js'),
      offscreen: join(project, 'src/zip/offscreen.js'),
      password: join(project, 'src/zip/password.js'),
    },
  }),
  build({
    ...common, format: 'iife', outdir: dist,
    entryPoints: ['attach','mail'].map(name => join(project,'src/content',name+'.js')),
  }),
  cp(join(project, 'engine', 'xlsx-engine.wasm'), join(dist, 'xlsx-engine.wasm')),
  cp(join(resources, 'ui-fonts', 'PretendardVariable.woff2'), join(dist, 'fonts', 'PretendardVariable.woff2')),
  ...['LICENSE.txt', 'NOTICE.txt', 'LICENSE-UNICODE.txt', 'THIRD-PARTY-NOTICES.txt'].map((name) => cp(join(resources, name), join(dist, 'licenses', name))),
  ...['Pretendard-OFL.txt', 'GowunDodum-OFL.txt', 'GowunBatang-OFL.txt'].map((name) => cp(join(resources, 'template-fonts', name), join(dist, 'licenses', name))),
]);
await writeFile(join(dist, 'resources.json'), JSON.stringify(Object.fromEntries(lists)));
console.log(`dist/에 확장프로그램을 만들었습니다. (${basename(dirname(modules))}: ${app})`);
