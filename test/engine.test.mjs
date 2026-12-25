// 엑셀 엔진(WASM)이 가상 파일시스템 위에서 열기, 재계산, 저장을 하는지 봅니다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { startEngine } from '../src/worker/engine.js';
import { makeXlsx } from './helpers/documents.mjs';

const { raw } = createRequire(import.meta.url)('../src/worker/shims/fs.js').__host;

function engine() {
  const waiting = new Map();
  let crash;
  const crashed = new Promise((_, reject) => { crash = reject; });
  crashed.catch(() => {});
  const send = startEngine({
    onLine(line) { let data; try { data = JSON.parse(line); } catch { return; } waiting.get(data.requestId)?.(data); },
    onCrash: crash,
    load: async () => ({ arrayBuffer: () => readFile(new URL('../engine/xlsx-engine.wasm', import.meta.url)) }),
  });
  return async (command, args) => {
    const requestId = crypto.randomUUID();
    const reply = await Promise.race([crashed, new Promise((resolve) => { waiting.set(requestId, resolve); send(`${JSON.stringify({ version: 1, requestId, command, ...args })}\n`); })]);
    if (!reply.ok) throw new Error(reply.error.message);
    return reply.result;
  };
}
const range = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 2 };

test('통합 문서를 열어 셀을 읽고 수식을 다시 계산합니다', { timeout: 30_000 }, async () => {
  raw.writeFileSync('/docs/예산.xlsx', await makeXlsx());
  const request = engine();
  const book = await request('open', { path: '/docs/예산.xlsx', locale: 'ko' });
  assert.equal(book.sheets[0].name, '예산');
  const cells = await request('read_range', { sessionId: book.sessionId, sheetId: book.sheets[0].id, range });
  assert.match(JSON.stringify(cells), /간식비/);
  const result = await request('recalc_cells', { path: '/docs/예산.xlsx', edits: [{ sheet: '예산', row: 0, column: 1, input: '2000' }], reads: [{ sheet: '예산', range }] });
  assert.equal(result.cells.find((cell) => cell.row === 0 && cell.column === 2).number, 24000);
  await request('close', { sessionId: book.sessionId });
});

test('재계산 엔진이 멈춰도 문서는 계속 읽습니다', { timeout: 30_000 }, async () => {
  raw.writeFileSync('/docs/서식없음.xlsx', await makeXlsx({ brokenStyles: true }));
  const request = engine();
  const book = await request('open', { path: '/docs/서식없음.xlsx', locale: 'ko' });
  await assert.rejects(request('recalc_cells', { path: '/docs/서식없음.xlsx', edits: [], reads: [{ sheet: '예산', range }] }), /계산하지 못했습니다/);
  const cells = await request('read_range', { sessionId: book.sessionId, sheetId: book.sheets[0].id, range });
  assert.match(JSON.stringify(cells), /재료비/);
});
