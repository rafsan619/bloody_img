import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { sniff } from '../../src/files/sniff.ts';
import { corpus, jpeg, latin, png, webp } from './fixtures.ts';

function ftyp(major: string, ...others: string[]): Buffer {
  const body = latin('ftyp' + major + '\0\0\0\0' + others.join(''));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length + 4, 0);
  return Buffer.concat([size, body, Buffer.alloc(8)]).subarray(0, 32);
}

test('JPEG, PNG and WebP are known by their first 32 bytes', async () => {
  assert.equal(sniff((await jpeg()).subarray(0, 32)), 'jpeg');
  assert.equal(sniff((await png()).subarray(0, 32)), 'png');
  assert.equal(sniff((await webp()).subarray(0, 32)), 'webp');
  assert.equal(sniff((await webp({ lossless: true })).subarray(0, 32)), 'webp');
});

test('the name makes no difference', () => {
  assert.equal(sniff(corpus('odd-png-named.jpg').subarray(0, 32)), 'png');
});

test('HEIC and AVIF are told apart', () => {
  assert.equal(sniff(ftyp('heic', 'mif1', 'heic')), 'heic');
  assert.equal(sniff(ftyp('heix', 'mif1')), 'heic');
  assert.equal(sniff(ftyp('mif1', 'mif1', 'heic')), 'heic');
  assert.equal(sniff(ftyp('avif', 'mif1', 'miaf')), 'avif');
  assert.equal(sniff(ftyp('avis', 'msf1')), 'avif');
  assert.equal(sniff(ftyp('mif1', 'miaf', 'avif')), 'avif');
});

test('a real AVIF file', async () => {
  const file = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#f00' } }).avif().toBuffer();
  assert.equal(sniff(file.subarray(0, 32)), 'avif');
});

test('anything else is unknown', () => {
  assert.equal(sniff(new Uint8Array()), 'unknown');
  assert.equal(sniff(latin('hello, this is only some text.....')), 'unknown');
  assert.equal(sniff(ftyp('isom', 'mp41')), 'unknown');
  assert.equal(sniff(latin('RIFF\x10\0\0\0WAVEfmt ')), 'unknown');
  assert.equal(sniff(Uint8Array.of(0xff, 0xd8)), 'unknown');
});
