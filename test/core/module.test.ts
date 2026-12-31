import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('module asks for nothing', async () => {
  const m = await WebAssembly.compile(await readFile(process.env.CORE_WASM ?? 'build/core.wasm'));
  assert.equal(WebAssembly.Module.imports(m).length, 0);
  const { exports } = await WebAssembly.instantiate(m, {});
  assert.equal((exports.sq_abi as () => number)(), 1);
});
