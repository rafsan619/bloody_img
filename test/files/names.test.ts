import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outName, uniqueNames } from '../../src/files/names.ts';

test('outName adds -small and the ending of the real kind', () => {
  assert.equal(outName('photo.png', 'jpeg'), 'photo-small.jpg');
  assert.equal(outName('holiday.JPEG', 'jpeg'), 'holiday-small.jpg');
  assert.equal(outName('my.file.png', 'png'), 'my.file-small.png');
  assert.equal(outName('noext', 'webp'), 'noext-small.webp');
  assert.equal(outName('a/beach.jpg', 'jpeg'), 'a/beach-small.jpg');
  assert.equal(outName('a.b/c', 'png'), 'a.b/c-small.png');
});

test('unsafe paths lose their leading parts', () => {
  for (const path of ['../../x.png', '/x.png', 'C:\\x.png', 'C:x.png', './x.png', '\\\\server\\..\\x.png']) {
    const out = outName(path, 'png');
    assert.ok(out === 'x-small.png' || out === 'server/x-small.png', `${path} gave ${out}`);
  }
  assert.equal(outName('a/../../b/x.png', 'png'), 'a/b/x-small.png');
  assert.equal(outName('a\\b\\x.png', 'png'), 'a/b/x-small.png');
});

test('characters that Windows refuses become _', () => {
  assert.equal(outName('a<b>c:d"e|f?g*h\x00i\x1fj\x7f.png', 'png'), 'a_b_c_d_e_f_g_h_i_j_-small.png');
  assert.equal(outName('d?r/x.png', 'png'), 'd_r/x-small.png');
});

test('names that would not extract on Windows are changed', () => {
  assert.equal(outName('CON/nul.txt/x.png', 'png'), '_CON/_nul.txt/x-small.png');
  assert.equal(outName('trip. /x.png', 'png'), 'trip/x-small.png');
  assert.equal(outName('', 'png'), 'picture-small.png');
  assert.equal(outName('..', 'jpeg'), 'picture-small.jpg');
});

test('a very long name is shortened to fit a file system', () => {
  const out = outName('é'.repeat(300) + '/' + '日'.repeat(300) + '.png', 'png');
  for (const part of out.split('/')) assert.ok(Buffer.byteLength(part) <= 255, `${Buffer.byteLength(part)} bytes`);
  assert.ok(out.endsWith('日-small.png'));
  assert.ok(!outName('😀'.repeat(100) + '.png', 'png').includes('�'));
  assert.ok(outName('😀'.repeat(100) + '.png', 'png').isWellFormed());
});

test('uniqueNames numbers repeats, whatever their capitals', () => {
  assert.deepEqual(uniqueNames(['A.jpg', 'a.jpg', 'a.jpg']), ['A.jpg', 'a (2).jpg', 'a (3).jpg']);
  assert.deepEqual(uniqueNames(['d/x.png', 'D/X.png', 'e/x.png']), ['d/x.png', 'D/X (2).png', 'e/x.png']);
  assert.deepEqual(uniqueNames(['a.b/c', 'a.b/c']), ['a.b/c', 'a.b/c (2)']);
  assert.deepEqual(uniqueNames([]), []);
});

test('a name that already has a number never clashes', () => {
  assert.deepEqual(uniqueNames(['a.jpg', 'a.jpg', 'A (2).jpg']), ['a.jpg', 'a (3).jpg', 'A (2).jpg']);
  assert.deepEqual(uniqueNames(['a (2).jpg', 'a (2).jpg', 'a.jpg', 'a.jpg']), ['a (2).jpg', 'a (2) (2).jpg', 'a.jpg', 'a (3).jpg']);
});

test('the two ways of writing an accented letter count as one name', () => {
  assert.deepEqual(uniqueNames(['\u00e9.jpg', 'e\u0301.jpg']), ['\u00e9.jpg', 'e\u0301 (2).jpg']);
});

test('names that Windows treats as one are one, and nothing reads backwards', () => {
  for (const [a, b] of [['ß', 'ẞ'], ['θ', 'ϴ'], ['σ', 'ς']]) {
    assert.deepEqual(uniqueNames([`${a}.png`, `${b}.png`]), [`${a}.png`, `${b} (2).png`]);
  }
  const marks = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
  assert.equal(outName(`a${marks}b/x${marks}.png`, 'png'), `a_________b/x_________-small.png`);
});
