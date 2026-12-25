import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extensionOf, matchesFormat, nameFromResponse, safeName } from '../src/page/formats.js';

const eucKr = 'attachment; filename="' + String.fromCharCode(0xb0, 0xe8, 0xc8, 0xb9) + '.hwp"'; // '계획'의 EUC-KR 바이트
test('응답에서 한글 파일 이름을 읽습니다', () => {
  assert.equal(nameFromResponse("attachment; filename=\"x.pdf\"; filename*=UTF-8''%EA%B3%84%ED%9A%8D.hwpx", ''), '계획.hwpx');
  assert.equal(nameFromResponse(eucKr, ''), '계획.hwp');
  assert.equal(nameFromResponse('attachment; filename=%B0%E8%C8%B9.hwp', ''), '계획.hwp');
  assert.equal(nameFromResponse(null, 'https://example.test/a/%EA%B3%84%ED%9A%8D.pdf?x=1'), '계획.pdf');
});
test('이름에서 경로와 못 쓰는 글자를 지웁니다', () => {
  assert.equal(safeName('../../a:b?.pdf'), 'a b .pdf');
  assert.equal(safeName(''), '문서');
  assert.equal(extensionOf('보고서.HWPX'), 'hwpx');
});
test('확장자와 내용이 맞는지 봅니다', () => {
  const html = new TextEncoder().encode('<!doctype html><h1>로그인</h1>');
  for (const extension of ['pdf', 'hwp', 'hwpx', 'xlsx']) assert.equal(matchesFormat(html, extension), false);
  assert.equal(matchesFormat(new TextEncoder().encode('%PDF-1.7'), 'pdf'), true);
  assert.equal(matchesFormat(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0), 'xlsx'), true);
  assert.equal(matchesFormat(Uint8Array.of(0x50, 0x4b), 'hwpx'), true);
});
