import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { makeZip } from '../../src/files/zip.ts';

const files = [
  { path: 'top.jpg', bytes: Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7 + (i >> 9)) & 255) },
  { path: 'folder/inner/beach-small.jpg', bytes: Buffer.from('beach') },
  { path: 'folder/日本語.png', bytes: Buffer.from('japanese') },
  { path: 'party 🎉.webp', bytes: Buffer.from('emoji') },
  { path: 'empty.png', bytes: new Uint8Array() },
];

const asBlobs = (of: typeof files) => of.map(({ path, bytes }) => ({ path, blob: new Blob([bytes as Uint8Array<ArrayBuffer>]) }));
const zipBytes = async (of = files) => Buffer.from(await (await makeZip(asBlobs(of))).arrayBuffer());

function listed(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/').normalize('NFC'))
    .sort();
}

/** Zips the files, unpacks them with another program, and compares every name and byte. */
async function unpacks(of: typeof files, unpack: (zip: string, out: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodpix-zip-'));
  try {
    const out = join(dir, 'out');
    mkdirSync(out);
    writeFileSync(join(dir, 'a.zip'), await zipBytes(of));
    unpack(join(dir, 'a.zip'), out);
    assert.deepEqual(listed(out), of.map((f) => f.path).sort());
    for (const f of of) assert.deepEqual(readFileSync(join(out, f.path)), Buffer.from(f.bytes), f.path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const windows = process.platform === 'win32';

test('names are not marked as coming from DOS, which would garble them on Linux', async () => {
  const zip = await zipBytes();
  const at = zip.readUInt32LE(zip.length - 22 + 16);
  assert.equal(zip[at + 5], 3);
  assert.equal((zip.readUInt32LE(at + 38) >>> 16).toString(8), '100644');
});

test('zip opens with unzip, every name and byte intact', { skip: windows }, async () => {
  await unpacks(files, (zip, out) => execFileSync('unzip', ['-qq', zip, '-d', out], { stdio: 'pipe' }));
});

test('zip opens with Windows tar', { skip: !windows }, async () => {
  // tar.exe skips names that the Windows code page can't hold, in any zip, so it gets the plain ones.
  const plain = files.filter((f) => /^[\x20-\x7e]+$/.test(f.path));
  assert.ok(plain.length >= 3);
  // Git's own tar can't read zips, so Windows' one is named in full.
  await unpacks(plain, (zip, out) => execFileSync('C:\\Windows\\System32\\tar.exe', ['-xf', zip, '-C', out], { stdio: 'pipe' }));
});

test('zip opens with Windows PowerShell, every name and byte intact', { skip: !windows }, async () => {
  await unpacks(files, (zip, out) =>
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:BLOODPIX_ZIP -DestinationPath $env:BLOODPIX_OUT'],
      { stdio: 'pipe', env: { ...process.env, BLOODPIX_ZIP: zip, BLOODPIX_OUT: out, PSModulePath: '' } },
    ),
  );
});

test('headers: stored, UTF-8, dated 1980-01-01, with the right checksums', async () => {
  const zip = await zipBytes();
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), files.length);
  let at = zip.readUInt32LE(end + 16);
  assert.equal(at + zip.readUInt32LE(end + 12), end);
  for (const f of files) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const local = zip.readUInt32LE(at + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    // flags, method, time and date, in the central record and the local one
    for (const [start, offset] of [[at, 8], [local, 6]] as const) {
      assert.equal(zip.readUInt16LE(start + offset), 0x0800);
      assert.equal(zip.readUInt16LE(start + offset + 2), 0);
      assert.equal(zip.readUInt16LE(start + offset + 4), 0);
      assert.equal(zip.readUInt16LE(start + offset + 6), 0x0021);
      assert.equal(zip.readUInt32LE(start + offset + 8), crc32(f.bytes));
      assert.equal(zip.readUInt32LE(start + offset + 12), f.bytes.length);
      assert.equal(zip.readUInt32LE(start + offset + 16), f.bytes.length);
    }
    const nameLength = zip.readUInt16LE(at + 28);
    assert.equal(zip.toString('utf8', at + 46, at + 46 + nameLength), f.path);
    at += 46 + nameLength;
  }
});

test('the result is a zip blob, and an empty one is allowed', async () => {
  assert.equal((await makeZip(asBlobs(files))).type, 'application/zip');
  const empty = await zipBytes([]);
  assert.equal(empty.length, 22);
  assert.equal(empty.readUInt32LE(0), 0x06054b50);
});

test('too many files or too many bytes are refused before anything is read', async () => {
  const one = { path: 'a', blob: new Blob() };
  await assert.rejects(makeZip(Array(65_535).fill(one)), RangeError);
  // Only the size is looked at, so no 4 GB has to exist.
  const huge = (size: number) => ({ path: 'big', blob: { size, arrayBuffer: () => assert.fail('it was read') } as unknown as Blob });
  await assert.rejects(makeZip([huge(2 ** 32)]), RangeError);
  await assert.rejects(makeZip([huge(2 ** 31), huge(2 ** 31)]), RangeError);
});

test('65,534 files are fine', async () => {
  const many = Array.from({ length: 65_534 }, (_, i) => ({ path: `${i}`, blob: new Blob() }));
  assert.ok((await makeZip(many)).size > 0);
});

test('only one picture is in memory at a time', async () => {
  let open = 0, most = 0;
  const blobs = Array.from({ length: 6 }, (_, i) => {
    const blob = new Blob([`picture ${i}`]);
    const read = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => { most = Math.max(most, ++open); const b = await read(); open--; return b; };
    return { path: `${i}`, blob };
  });
  await makeZip(blobs);
  assert.equal(most, 1);
});
