# Squeeze Image Compressor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a private, in-browser batch image compressor whose compression core is a small WebAssembly module written in Blood.

**Architecture:** A static TypeScript page hands each picture to a Web Worker. The worker runs one Blood wasm instance that opens, resizes, turns, colour-reduces and saves the picture. TypeScript handles metadata, zip files and the screen. The module has zero imports.

**Tech Stack:** Blood 0.0.28, Clang and wasm-ld (20.1.8 on Windows, 23.1.8 or later in CI), TypeScript 7.1.2, Vite 8.4.6, Node 24, Playwright 1.66.1. Test only: sharp 0.35.6, pngjs 7.0.0, jpeg-js 0.4.4, ssim.js 5.0.1, fast-check 5.0.1, @axe-core/playwright 4.14.1.

**Spec:** [2027-01-01-image-compressor-design.md](../specs/2027-01-01-image-compressor-design.md)

## Global Constraints

- Blood is pinned: `toolchain: "0.0.28"`. Every Blood fact comes from the `v0.0.28` tag, not from memory and not from the main branch.
- `WebAssembly.Module.imports(module).length === 0`, always.
- Never read or port libimagequant or pngquant source (GPL). Use the published methods named in Task 5.
- No runtime npm dependencies except the two font packages. No CDN, analytics or remote requests.
- Pixel limits: 24,000,000 on phones, 48,000,000 on computers. File limits: 40 MB and 150 MB. Batch limits: 50 and 500.
- Module budget: at most 300 KB gzip at Gate 1 (raised from 250 by the owner after the first run). The owner sets the final limit at Gate 2, from measured numbers. 1 KB is 1,000 bytes. Always measure `build/release.wasm`. Decided at Gate 2: 300 KB is the final limit.
- Private details never survive in any output, including kept originals.
- Interface wording follows the spec: sentence case, plain verbs, errors that say what to do.
- Blood traps on integer overflow, even in release builds. Use `@overflow(wrap)` only on functions that need wrapping, and clamp before narrowing.
- Every commit leaves `npm run check` passing.
- Never publish, deploy or push without the owner's explicit yes.

## Review Focus

1. **A CMYK or grey JPEG with its own colour profile:** the output is RGB, so the old profile must be dropped or colours go badly wrong. Pinned in Task 8.
2. **A file whose name lies** (a PNG called `.jpg`): handled by its real type, and saved with the right ending. Pinned in Tasks 9 and 11.
3. **Very long, thin pictures** (1 by 20,000 pixels): PNG and JPEG work. WebP stops at 16,383 per side and must say so instead of failing vaguely. Pinned in Task 11.
4. **Files with the same name** from different folders, or differing only in capitals: all survive in the zip on Windows and Mac. Pinned in Task 9.
5. **Changing a setting halfway through a batch:** no row ever shows a result from the old setting as final. Pinned in Task 10.

---

## How the agents share the work

```
WAVE 0  one agent, in order       Task 1 -> Task 2 -> Task 3 -> GATE 1 (owner decides)
                                                                   |
WAVE 1  five agents at once    +----------+----------+----------+----------+
                               |          |          |          |          |
                             Lane A     Lane B     Lane C     Lane D     Lane E
                             colours    JPEG       metadata   workers    screen
                             T4,T5,T6   T7         T8,T9      T10        T12,T13
                               |          |          |          |          |
WAVE 2  one agent, in order    +----------+----------+----------+----------+
                                          Task 11 -> GATE 2 -> Task 14
                                                                   |
WAVE 3  two agents at once                              Task 15    Task 16
                                                                   |
WAVE 4  one agent                                              Task 17
```

| Lane | Owns these paths. Nobody else edits them during Wave 1 | Suits |
|---|---|---|
| A | `core/src/palette*.blood`, `core/src/png_out*.blood`, `core/examples/palette_try/**`, `docs/results/palette-tuning.md`, and the quality table in the spec | Strongest model: hard algorithms in an unfamiliar language |
| B | `core/src/jpeg_opt*.blood` | Strongest model |
| C | `src/files/**`, `test/files/**` | Mid-tier |
| D | `src/engine/pool.ts`, `src/engine/protocol.ts`, `test/engine/pool.test.ts` | Mid-tier |
| E | `src/ui/**`, `index.html`, `src/style.css`, `vite.config.ts`, `test/ui/**` | Strong at design; uses the frontend-design skill |

Rules for running it:

- Each Wave 1 lane works in its own git worktree and branch (superpowers:using-git-worktrees), cut from the Gate 1 commit.
- Shared files (`workspace.blood`, `core/src/main.blood`, `package.json`, `tsconfig.json`, `playwright.config.ts`, `src/core/codec.ts`, `src/engine/types.ts`) are frozen during Wave 1. A lane that needs a change stops and reports it.
- Every task gets a fresh reviewer before it is merged. Merge order: C, D, B, A, E. Run `npm run check` after each merge.
- Lanes A and B must read `docs/guide/language.md`, `ownership.md`, `traps.md` and `testing.md` at the v0.0.28 tag before writing code.

## File map

```
workspace.blood                 members and compiler pin
core/package.blood              the "squeeze" package
core/src/main.blood             exported functions only (T2, T11)
core/src/turn.blood             EXIF orientation (T2)
core/src/png_out.blood          palette and truecolour PNG writers (T4)
core/src/palette.blood          exact palette, splitting, k-means (T5)
core/src/palette_map.blood      mapping and dithering (T6)
core/src/jpeg_opt.blood         JPEG table optimiser (T7)
core/src/*_tests.blood          tests beside each file
vendor/image/                   copy of Blood's image library, MIT
src/core/codec.ts               typed wrapper over the module (T2)
src/files/{sniff,meta,zip,names}.ts   (T8, T9)
src/engine/types.ts             shared types (T2)
src/engine/{protocol,pool}.ts   worker pool (T10)
src/engine/{job,worker}.ts      one picture, start to finish (T11)
src/ui/*.ts, src/style.css, index.html   (T12-T14)
src/privacy.ts, public/sw.js, public/_headers   (T15)
core/examples/palette_try/       tuning-only module (stub in T1, filled in T6)
playwright.config.ts            three browsers, tests run against built files (T1)
scripts/{build-core,size,corpus,gate1,gate2,sw-files}.mjs
test/{core,files,engine,ui,e2e}/
.github/workflows/check.yml     (T16)
```

---

## Wave 0: prove it works

### Task 1: Project, tools and a first Blood module

**Files:**
- Create: `workspace.blood`, `core/package.blood`, `core/src/main.blood`, `core/src/main_tests.blood`, `vendor/image/**`, `vendor/image/ORIGIN.md`, `core/examples/palette_try/{package.blood,src/main.blood}`, `package.json`, `tsconfig.json`, `playwright.config.ts`, `.gitignore`, `scripts/build-core.mjs`, `docs/setup-windows.md`, `THIRD-PARTY-NOTICES.md`
- Test: `core/src/main_tests.blood`, `test/core/module.test.ts`

**Interfaces:**
- Produces: `npm run build:core` writes `build/core.wasm`. `npm run check` runs `build:core`, `blood check`, `blood test`, `tsc --noEmit` and `node --test "test/{core,files,engine}/**/*.test.ts"`, in that order, so it works on a fresh copy. The module exports `sq_abi() -> u32`, which returns `1`.

- [ ] **Step 1: Ask the owner before installing anything.** State each item: LLVM 20.1.8 (386 MB, winget), Blood 0.0.28 for Windows (123 MB, GitHub), npm packages. Go on only with a yes.

- [ ] **Step 2: Install the tools and record it in `docs/setup-windows.md`**

```powershell
winget install LLVM.LLVM --version 20.1.8
curl.exe -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.28/tools/install/install.ps1
# Read install.ps1 before running it.
powershell -ExecutionPolicy Bypass -File install.ps1 -Version 0.0.28 -ExpectedSha256 096ab95093b94792736121437f43f5eed7a240d14030196c126db79dd1f6aa0b
[Environment]::SetEnvironmentVariable('BLOOD_CC','C:\Program Files\LLVM\bin\clang.exe','User')
[Environment]::SetEnvironmentVariable('BLOOD_WASM_LD','C:\Program Files\LLVM\bin\wasm-ld.exe','User')
[Environment]::SetEnvironmentVariable('BLOOD_CACHE_MAX_GB','3','User')
```

Run in a new window: `blood --version`. Expected: contains `0.0.28`.

- [ ] **Step 3: Copy the image library.** From tag `v0.0.28`, copy `pkg/image/**/*.blood` to `vendor/image/`, leaving out `cabi/` and every `*_tests.blood`. In its `package.blood`, remove `test_caps` and `test_deps`. `ORIGIN.md` records the tag, the commit and those edits. Copy Blood's `LICENSE` beside it, and put the libdeflate, Zstandard and image-rs entries from Blood's `THIRD-PARTY-NOTICES.md` in ours. Reason: issue 13748 breaks fetching on Windows.

- [ ] **Step 4: Write the project files**

```blood
// workspace.blood
Workspace { members: ["core", "core/examples/palette_try", "vendor/image"], toolchain: "0.0.28" }

// core/package.blood
Package {
    name: "squeeze"
    src: "src"
    caps: []
    deps: [Dep { name: "image" }]
    ffi: Ffi { symbols: ["sq_*"] }
}

// core/examples/palette_try/package.blood
Package {
    name: "palette_try"
    src: "src"
    caps: []
    deps: [Dep { name: "squeeze" }, Dep { name: "image" }]
    ffi: Ffi { symbols: ["sqt_*"] }
}
```

  Its `main.blood` starts as one export, `sqt_abi() -> u32`, returning 1.

  Install every npm package named in Tech Stack now, at those exact versions, because `package.json` is frozen in Wave 1. `tsconfig.json` sets `strict`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly` and `verbatimModuleSyntax`: Node 24 runs `.ts` files directly, so imports need the `.ts` ending, and `enum` and parameter properties are not allowed. `playwright.config.ts` has Chromium, Firefox and WebKit projects and serves built files with `vite preview`, never the development server, whose inline styles the security policy would block.

- [ ] **Step 5: Write the failing tests**

```blood
namespace squeeze.tests
test "abi version" { assert squeeze.sq_abi() == 1 }
```

```ts
// test/core/module.test.ts
test('module asks for nothing', async () => {
  const m = await WebAssembly.compile(await readFile('build/core.wasm'));
  assert.equal(WebAssembly.Module.imports(m).length, 0);
  const { exports } = await WebAssembly.instantiate(m, {});
  assert.equal((exports.sq_abi as () => number)(), 1);
});
```

Run: `blood test squeeze` and `node --test test/core/`. Expected: both FAIL (no `sq_abi`, no `build/core.wasm`).

- [ ] **Step 6: Implement** `@export("sq_abi") pub fn sq_abi() -> u32` in `core/src/main.blood`, and `scripts/build-core.mjs`, which runs exactly:

```sh
blood build squeeze --emit cdylib --target wasm32-unknown-unknown --opt z -o build/core.wasm
```

- [ ] **Step 7: Run `npm run build:core` and `npm run check`.** Expected: PASS. Not yet known: whether Clang 20.1.8 on Windows builds this target, since Blood's own wasm tests use Clang 23. If the Windows build fails for a Windows-only reason, stop and tell the owner about the fallback: turn on virtualisation in the BIOS, install WSL2 with Ubuntu 24.04, and use the Linux release.

- [ ] **Step 8: Commit** `chore: Blood toolchain, vendored image library and first wasm module`

### Task 2: The core interface, using Blood's stock encoders

**Files:**
- Modify: `core/src/main.blood`, `core/src/main_tests.blood`
- Create: `core/src/turn.blood`, `core/src/turn_tests.blood`, `src/core/codec.ts`, `src/engine/types.ts`
- Test: `test/core/codec.test.ts`

**Interfaces:**
- Produces the exports below. Status codes: `0` ok, `1` unsupported, `2` malformed, `3` too big, `4` bad handle, `5` bad argument. Formats: `1` PNG, `2` JPEG, `4` WebP. All numbers in buffers are little-endian.

```blood
sq_inspect(bytes: [u8], mut out: [u8]) -> i32            // 16 bytes: w u32, h u32, format u8, channels u8, alpha u8, 5 zeros. Width and height are also written with status 3
sq_decode(bytes: [u8], max_pixels: u32, mut status: [u8]) -> u64   // 4-byte status; 0 means failed
sq_size(pic: u64, mut out: [u8]) -> i32                  // 8 bytes: w u32, h u32
sq_resize(pic: u64, w: u32, h: u32) -> i32
sq_turn(pic: u64, orientation: u32) -> i32               // EXIF 1-8
sq_encode(pic: u64, format: u32, quality: u32, mut info: [u8]) -> u64   // 8-byte info, below
sq_out_len(out: u64) -> u32
sq_out_read(out: u64, mut dst: [u8]) -> i32
sq_free_pic(pic: u64) -> u32                             // 1 freed, 0 not a live handle
sq_free_out(out: u64) -> u32
```

`info`: status `i32`; method `u8` (`0` lossless, `1` exact palette, `2` reduced palette, `3` JPEG); looks-like-photo `u8`; colours minus 1 `u8`; one zero.

```ts
// src/engine/types.ts
export type Kind = 'jpeg' | 'png' | 'webp';
export type Settings = { format: 'same' | Kind; quality: number; maxEdge: number | null };
export type Limits = { maxPixels: number; maxBytes: number };
export type Stage = 'reading' | 'opening' | 'resizing' | 'saving';
export type Note = 'kept' | 'animated-kept' | 'looks-like-photo' | 'bigger-than-original';
export type FailCode = 'unsupported' | 'heic' | 'avif' | 'damaged' | 'too-many-pixels' | 'too-many-bytes'
  | 'webp-too-long' | 'jpeg-too-long' | 'out-of-memory' | 'crashed' | 'timed-out';
export type FailDetail = { megapixels?: number };
export type JobEvents = { onStage(id: number, s: Stage): void; onDone(id: number, r: Result): void; onFail(id: number, code: FailCode, detail?: FailDetail): void };
export type Result = { bytes: Uint8Array; kind: Kind; width: number; height: number; notes: Note[] };

// src/core/codec.ts
export class CodecError extends Error { code: 'unsupported' | 'damaged' | 'too-big' | 'out-of-memory' | 'internal' }
export type EncodeInfo = { method: 'lossless' | 'exact-palette' | 'reduced-palette' | 'jpeg'; looksLikePhoto: boolean; colours: number };
export class Codec {
  static create(module: WebAssembly.Module): Promise<Codec>;
  readonly dead: boolean;                       // true after any crash
  inspect(bytes: Uint8Array): { width: number; height: number; kind: Kind; hasAlpha: boolean };
  open(bytes: Uint8Array, maxPixels: number): Picture;
}
export class Picture {
  readonly width: number; readonly height: number;
  resize(w: number, h: number): void;
  turn(orientation: number): void;
  encode(kind: Kind, quality: number): { bytes: Uint8Array; info: EncodeInfo };
  free(): void;
}
```

- [ ] **Step 1: Write the failing Blood tests** for `turn`, on a 2 by 3 picture whose pixels are numbered 1 to 6 in reading order. `turn(img: view image.Image, orientation: u32) -> Option<image.Image>` must give:

| Orientation | Size | Reading order |
|---|---|---|
| 1 | 2x3 | 1 2 3 4 5 6 |
| 2 | 2x3 | 2 1 4 3 6 5 |
| 3 | 2x3 | 6 5 4 3 2 1 |
| 4 | 2x3 | 5 6 3 4 1 2 |
| 5 | 3x2 | 1 3 5 2 4 6 |
| 6 | 3x2 | 5 3 1 6 4 2 |
| 7 | 3x2 | 6 4 2 5 3 1 |
| 8 | 3x2 | 2 4 6 1 3 5 |
| 0 or 9 | | `.None` |

- [ ] **Step 2: Write the failing Node tests** in `test/core/codec.test.ts`
  - `png round trip is exact`: a 64 by 48 RGBA picture with every alpha value, made by pngjs, opened, encoded at quality 100, decoded by pngjs. Every byte equal, except colour under alpha 0.
  - `webp round trip is exact`: same, decoded by sharp.
  - `jpeg is valid`: decoded by both jpeg-js and sharp, right size.
  - `transparent becomes white in jpeg`: a fully transparent picture decodes to at least 254 in every channel.
  - `too big is refused before opening`: a header-only PNG claiming 30,000 by 30,000 gives `CodecError` with code `too-big`, and `inspect` still reports 30,000 by 30,000.
  - `many small chunks`: a valid PNG split into 5,000 IDAT chunks opens. Blood's default limit of 4,096 would call it damaged.
  - `damaged file`: a JPEG cut at 50% either opens or gives `damaged`, never a `WebAssembly.RuntimeError`.
  - `freed twice`: calling `free()` twice does not throw.
  - `memory is flat`: 200 open, encode, free rounds; `memory.buffer.byteLength` after round 200 equals round 50.

Run: `npm run check`. Expected: FAIL.

- [ ] **Step 3: Implement the exports.** Keep each `image.Image` and each output in a `std.hot` box, using `std.hot.try_box_new`, `try_with_box`, `try_with_box_mut` and `try_box_drop`. Convert `image.Error` to status codes with `try`/`catch`; no export may declare `fails`. The `try`/`catch` goes inside the `try_with_box` closure, which returns a status or `Option`, because Blood closures can't pass failures out. Always pass `image.Caps { max_pixels, max_chunks: 1_000_000 }`. `sq_inspect` uses `max_pixels` 4,294,967,295, so the page can report the true size; also catch `.PixelLimit { w, h }` and write both numbers before returning 3. Resize with `image.resize_with_cap`. JPEG: `flatten_rgba(…, 0xffffff)`, then `jpeg_encode_420` below quality 90 and `jpeg_encode` from 90. PNG: `png_encode`. WebP: `webp_encode`.

- [ ] **Step 4: Implement `codec.ts`.** Call `__wasm_call_ctors()` once if it is exported. Get buffers from `blood_alloc(size, 16) >>> 0`; `0` means `out-of-memory`. Free with `blood_free(ptr, size)` in a `finally`. Re-create typed arrays after every call, because memory may have moved. `u64` values are BigInt. A thrown `RuntimeError` sets `dead` first and becomes `CodecError('internal')`, as does every later call. Skip `blood_free` when dead: Blood refuses it after a crash, and that second error would hide the first.

- [ ] **Step 5: Run `npm run build:core` and `npm run check`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: open, resize, turn and save pictures from Blood`

### Task 3: Test pictures and Gate 1

**Files:**
- Create: `scripts/corpus.mjs`, `scripts/size.mjs`, `scripts/gate1.mjs`, `test/corpus/SOURCES.md`, `docs/results/gate1.md`

**Interfaces:**
- Produces: `node scripts/corpus.mjs` fills `test/corpus/` with `photo-*.jpg` (10), `screen-*.png` (10) and `odd-*` files. `node scripts/size.mjs build/core.wasm --max-gzip 300000 [--max-brotli N]` exits 1 when over.

- [ ] **Step 1: Build the test set.** `screen-*.png` are Playwright screenshots of ten small local HTML pages: a settings page, table, chart, code, form, icons, dark theme, map-like drawing, long article, and a page with a photo in it. `photo-*.jpg` are ten named CC0 photos from Wikimedia Commons, at least one of them 12 megapixels. List title, author, URL and SHA-256 in `SOURCES.md`, and get the owner's yes before downloading. Commit the whole set, because screenshots differ between systems. `odd-*`, made with sharp or by hand: grey JPEG, CMYK JPEG with profile, progressive JPEG, 1 by 1, 1 by 20,000, 16-bit PNG, interlaced PNG, animated WebP, all eight orientations, a JPEG with GPS, a Display P3 JPEG, and a PNG named `.jpg`.

- [ ] **Step 2: Write `gate1.mjs`.** It measures and prints one row for each of the spec's five conditions:
  1. Imports are 0.
  2. All 20 pictures decode in sharp and in pngjs or jpeg-js. PNG pixels are equal. JPEG at quality 80 is as good as the usual library (libjpeg-turbo through sharp, same settings): `mssim` no more than 0.0005 lower and at most 1% bigger, for each photo. Use `downsample: false`.
  3. The 12-megapixel JPEG: median of 5 runs of open plus save is at most 3,000 ms.
  4. gzip -9 size is at most 300,000 bytes.
  5. 1,000 mixed good and bad calls: memory after call 1,000 equals call 50. 10,000 damaged files (fast-check, fixed seed 20270101: flipped bytes, cuts, swapped chunks) cause 0 traps, and none takes over 5 seconds.

- [ ] **Step 3: Run `node scripts/gate1.mjs`** and save its real output, pass or fail, in `docs/results/gate1.md`.
- [ ] **Step 4: Run the same gate on Linux.** This needs a GitHub repository, so ask the owner first. With a yes, create a private one and run `gate1.mjs` in a small workflow using Task 16's install steps. Without one, write "Linux: not run, owner's choice" in the results. Never leave it looking like a pass.
- [ ] **Step 5: Commit** `test: Gate 1 measurements`
- [ ] **Step 6: STOP. Show the owner the table and ask whether to go on.** If any row fails, recommend approach C from the spec. Do not loosen a limit to pass.

---

## Wave 1: five lanes at once

### Task 4 (Lane A): PNG writers

**Files:**
- Create: `core/src/png_out.blood`, `core/src/png_out_tests.blood`

**Interfaces:**
- Produces:

```blood
namespace squeeze.png_out
pub struct Indexed { w: u32, h: u32, palette: Vec<u32>, indices: Vec<u8> }   // palette entries: r | g<<8 | b<<16 | a<<24
pub fn write_indexed(ix: view Indexed, level: u8) -> Option<Vec<u8>>          // .None if empty, over 256 colours, or an index is out of range
pub fn write_truecolour(img: view image.Image, level: u8) -> Vec<u8>
pub fn level_for(pixels: u64) -> u8                                           // 9 up to 4,000,000 pixels, else 6
```

- [ ] **Step 1: Write the failing tests**
  - `depths`: 2, 4, 16 and 256 colours give IHDR bit depth 1, 2, 4 and 8, colour type 3.
  - `odd widths survive`: widths 1, 3, 7 and 9 at each depth; `image.decode` returns the exact colours.
  - `see-through colours come first`: a palette of [opaque, alpha 128, opaque, alpha 0] writes a `tRNS` chunk of exactly 2 bytes, and the decoded picture is unchanged.
  - `no tRNS when solid`: an all-opaque palette writes no `tRNS`.
  - `bad input`: 257 colours, 0 colours and index 5 of a 4-colour palette each give `.None`.
  - `truecolour round trip`: opaque and see-through pictures decode exactly; opaque ones use colour type 2.
  - Property test with `std.Tape`: any size from 1 to 40 per side and any palette of 1 to 256 round-trips.

- [ ] **Step 2: Run `blood test squeeze`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Chunk layout: signature, IHDR, PLTE, tRNS if needed, one IDAT, IEND. Each chunk is length, type, data, then `std.hash.crc32` of type plus data, all big-endian. Pack pixels with the leftmost in the highest bits and use filter byte 0 on every row. Compress with `std.compress.deflate.deflate_zlib_level`. For truecolour, use `image.png.filter_row(row, above, rgb, mut out)`. Do not use `image.png.compress_rows`: it skips matching on photo-like data.
- [ ] **Step 4: Run `blood test squeeze`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): palette and truecolour PNG writers`

### Task 5 (Lane A): Choosing the colours

**Files:**
- Create: `core/src/palette.blood`, `core/src/palette_tests.blood`

**Interfaces:**
- Consumes: `squeeze.png_out.Indexed`
- Produces:

```blood
namespace squeeze.palette
pub struct Palette { colours: Vec<u32>, error: u64 }     // error in thousandths of mean squared error per channel
pub fn exact(img: view image.Image) -> Option<squeeze.png_out.Indexed>   // .None above 256 colours
pub fn max_error(quality: u32) -> u64                    // the spec's table, straight-line between steps
pub fn choose(img: view image.Image, limit: u64) -> Option<Palette>      // smallest palette within limit; .None if 256 colours miss it
pub fn distance(a: u32, b: u32) -> u32
```

- [ ] **Step 1: Write the failing tests**
  - `exact`: 256 different colours give `.Some`, 257 give `.None`. All alpha-0 pixels count as one colour, whatever RGB they hide.
  - `max_error`: 80 gives 10310, 85 gives 8805, 0 gives 163340, 100 gives 5170.
  - `distance`: equal colours give 0; it is symmetric; two alpha-0 colours always give 0; opaque black to opaque white gives 1,170,450.
  - `four flat colours`: a picture of 4 colours with up to 1 step of noise gives at most 8 colours at quality 80.
  - `solid stays solid`: an opaque picture gives only alpha-255 colours.
  - `see-through stays see-through`: if any pixel has alpha 0, one palette entry is exactly 0.
  - `noise is refused`: 128 by 128 random RGB at quality 99 gives `.None`.
  - `same input, same palette`: two runs are identical.

- [ ] **Step 2: Run `blood test squeeze`.** Expected: FAIL.
- [ ] **Step 3: Implement**, in this order. Sources: Wu 1991 (variance splitting), Lloyd (k-means).

  1. Work in premultiplied RGBA: `p = (c * a + 127) / 255`.
  2. `distance = 3*(dr² + (dr-da)²) + 4*(dg² + (dg-da)²) + 2*(db² + (db-da)²)`. This adds the error seen on black to the error seen on white.
  3. Histogram: open-addressed table of 2^18 slots holding a key, a `u32` count, four `u64` sums and one `u64` sum of each pixel's own weighted square, `3*(r²+(r-a)²) + 4*(g²+(g-a)²) + 2*(b²+(b-a)²)`. Start with the top 6 bits of each channel. If the table passes 75% full, rebuild at 5 bits, then 4.
  4. The total error of any group to a colour can then be worked out exactly from those sums, without the pixels: `(own squares + count * colour's own square) - 2 * cross term`. Do it in `i64` and in that order: Blood stops the program if a `u64` goes below zero, and `r - a` is never positive here.
  5. Start with one box. Repeatedly take the box with the most error, sort it along its widest-variance channel, and cut where the two halves' summed error is lowest.
  6. Binary-search the size from 2 to 256. For each candidate run k-means for at most 8 rounds, stopping when a round improves by under 0.1%. Move an empty group to the histogram entry with the worst error.
  7. `error = total * 1000 / (18 * pixels)`. Use `u64`, and divide before multiplying if the product could overflow.
  8. Convert back from premultiplied with rounding. Keep opaque pictures at alpha 255 and reserve one exact transparent entry when needed.

  Keep tables on the heap: the wasm stack is 1 MiB.
- [ ] **Step 4: Run `blood test squeeze`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): choose a reduced palette for a quality target`

### Task 6 (Lane A): Applying the colours

**Files:**
- Create: `core/src/palette_map.blood`, `core/src/palette_map_tests.blood`
- Modify: `core/examples/palette_try/src/main.blood` (add `sqt_palette`, used only for tuning)

**Interfaces:**
- Consumes: `squeeze.palette.{Palette, distance}`, `squeeze.png_out.Indexed`
- Produces:

```blood
namespace squeeze.palette_map
pub fn is_flat(img: view image.Image) -> bool            // at least half the pixels equal their left neighbour
pub fn apply(img: view image.Image, pal: view squeeze.palette.Palette, dither: u32) -> squeeze.png_out.Indexed   // dither 0-16
pub fn to_image(ix: view squeeze.png_out.Indexed) -> image.Image
```

- [ ] **Step 1: Write the failing tests**
  - `nearest without dithering`: on 1,000 random pixels, `apply(…, 0)` matches a plain search of the whole palette by `distance`.
  - `dithering keeps the average`: a flat grey of 100 with the palette black and white at strength 16 averages between 96 and 104 over 64 by 64.
  - `no speckles in see-through areas`: alpha-0 pixels always map to the transparent entry, and neighbours receive no error from them.
  - `is_flat`: true for a two-colour block picture, false for random noise.
  - `to_image` gives back exactly the palette colours, at the right size.

- [ ] **Step 2: Run `blood test squeeze`.** Expected: FAIL.
- [ ] **Step 3: Implement.** For each palette entry, list the others by distance. Start from the previous pixel's match, `s`, and walk the neighbours of `s`. Stop when `distance(s, neighbour) >= 4 * distance(pixel, s)`. Keep that limit fixed for the whole walk: tightening it as better matches turn up can miss the true nearest (Orchard, 1991). Dither with Floyd-Steinberg (7, 3, 5, 1 sixteenths), alternating direction each row, with `i16` errors in sixteenths kept for two rows only. Clamp every adjusted channel to 0-255 before searching.
- [ ] **Step 4: Run `blood test squeeze`.** Expected: PASS.
- [ ] **Step 5: Tune once.** On the ten `screen-*.png`, compare dithering at 0, 8, 10 and 16, and the quality 80 limit at 8,000, 10,310 and 13,000. Record size and SSIM in `docs/results/palette-tuning.md`. Change the table or the default strength (10, or 0 when `is_flat`) only if that file shows a clear gain, and update the spec to match.
- [ ] **Step 6: Commit** `feat(core): map and dither pictures to a palette`

### Task 7 (Lane B): Better JPEG code tables

**Files:**
- Create: `core/src/jpeg_opt.blood`, `core/src/jpeg_opt_tests.blood`

**Interfaces:**
- Produces: `namespace squeeze.jpeg_opt`, `pub fn optimise(jpeg: [u8]) -> Option<Vec<u8>>`. It accepts only the layout Blood's own encoder writes (JFIF, 2 DQT, SOF0 with 3 components, 4 DHT, one SOS with no restart markers) and returns `.None` for anything else.

- [ ] **Step 1: Write the failing tests**
  - `pixels do not change`: gradient, noise, flat and checkerboard pictures of 1x1, 8x8, 17x33 and 200x150, at qualities 1, 50, 80 and 100, in 4:2:0 and 4:4:4. `image.decode` of the result equals `image.decode` of the input, byte for byte.
  - `never bigger`: in all those cases, the result is no longer than the input.
  - `flat picture`: one solid colour works (very few symbols in use).
  - `dummy is not longest`: counts of 1, 1 and 5 plus the dummy still give valid tables, with no code made only of ones.
  - `really helps`: a 200x150 gradient with noise at quality 80 comes out strictly smaller.
  - `other files are refused`: a progressive JPEG, a PNG, an empty input and a JPEG cut short all give `.None` with no trap.
  - Property test: any random bytes give `.None` or `.Some`, never a trap.

- [ ] **Step 2: Run `blood test squeeze`.** Expected: FAIL.
- [ ] **Step 3: Implement**, reading the scan twice.

  1. Walk the scan with the four tables found in the file's own DHT segments, skipping `FF 00` stuffing, and count each DC and AC symbol per table. Luma has four blocks per unit in 4:2:0 and one in 4:4:4.
  2. For each table, add a dummy symbol 256 with count 1 and call `image.entropy.canonical(freq, 15)`. Take only the code lengths, from the low 4 bits of each entry of `words`: its codes are stored in reverse bit order. If the dummy's code is not among the longest, swap its length with any symbol that has the longest length. This is common, and the set of lengths stays valid. Then assign JPEG codes in order of length, then symbol, with the dummy last of the longest length. That keeps the all-ones code unused, as JPEG requires. Leave the dummy out of the DHT counts and symbols.
  3. Write the headers unchanged except for the four new DHT segments, then re-code the scan. Copy the extra magnitude bits as they are. Stuff `00` after every `FF`, and pad the last byte with ones.
  4. If the result is not smaller, return a copy of the input.

- [ ] **Step 4: Run `blood test squeeze`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): fit JPEG code tables to each picture`

### Task 8 (Lane C): File types and metadata

**Files:**
- Create: `src/files/sniff.ts`, `src/files/meta.ts`
- Test: `test/files/sniff.test.ts`, `test/files/meta.test.ts`

**Interfaces:**
- Consumes: `Kind` from `src/engine/types.ts`
- Produces:

```ts
export function sniff(head: Uint8Array): Kind | 'heic' | 'avif' | 'unknown';   // first 32 bytes
export type Meta = { orientation: number; icc: Uint8Array | null; pngColour: Uint8Array | null; animated: boolean };
export function readMeta(bytes: Uint8Array, kind: Kind): Promise<Meta>;
export function addMeta(bytes: Uint8Array, kind: Kind, meta: { icc: Uint8Array | null; pngColour?: Uint8Array | null; orientation?: number }): Promise<Uint8Array>;
export function stripPrivate(bytes: Uint8Array, kind: Kind): Uint8Array;
export function readSize(head: Uint8Array, kind: Kind): { width: number; height: number } | null;   // from the first 256 KB
```

- [ ] **Step 1: Write the failing tests**
  - `sniff`: right answer for JPEG, PNG, WebP, HEIC (`ftypheic`, `ftypmif1` with a `heic` brand) and AVIF (`ftypavif`), whatever the name. Empty and text input give `unknown`.
  - `orientation`: 1 to 8 read from big- and little-endian EXIF. Missing, broken or out-of-range values give 1.
  - `profile round trip`: an RGB profile of 200,000 bytes survives into JPEG (split across several APP2 parts), PNG and WebP. sharp's `metadata().icc` equals the original.
  - `only RGB profiles are kept`: profiles whose bytes 16-19 are `CMYK` or `GRAY` give `icc: null`.
  - `private details go`: for each kind, a file with GPS, XMP, IPTC and a comment, once stripped, has none of them, still opens in sharp, and has identical pixels.
  - `orientation survives stripping`: a JPEG with orientation 6 still reports 6, and its EXIF holds nothing else.
  - `nothing hides after the end`: a JPEG with a second JPEG (with its own GPS) after its end marker, a PNG with bytes after IEND and a WebP with bytes after its stated length all lose the extra data.
  - `readSize`: right for every test picture, and `null` when the size is not in the first 256 KB.
  - `nothing to strip`: a clean file comes back byte for byte.
  - `damaged input`: files cut at every 10% never hang and either return or throw `RangeError`.

- [ ] **Step 2: Run `node --test "test/files/*.test.ts"`.** Expected: FAIL.
- [ ] **Step 3: Implement**

| Kind | Remove | Keep |
|---|---|---|
| JPEG | APP1, APP2 without `ICC_PROFILE`, APP3-APP13, APP15, COM, and everything after the end marker | APP0, APP2 with `ICC_PROFILE`, APP14 |
| PNG | `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME`, and everything after `IEND` | Everything else |
| WebP | `EXIF`, `XMP ` and their VP8X flags, and everything after the RIFF length | Everything else |

  If the orientation was not 1, write back an EXIF block holding only that tag. PNG `iCCP` data goes through `CompressionStream('deflate')`. `pngColour` holds the raw `sRGB`, `gAMA`, `cHRM` and `cICP` chunks and is only written to PNG. WebP needs a `VP8X` header added when a profile or EXIF is present. "Animated" means a PNG `acTL` chunk or the VP8X animation flag. Check every length against the bytes left before using it.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: read, carry over and remove picture metadata`

### Task 9 (Lane C): Names and zip

**Files:**
- Create: `src/files/names.ts`, `src/files/zip.ts`
- Test: `test/files/names.test.ts`, `test/files/zip.test.ts`

**Interfaces:**
- Produces:

```ts
export function outName(path: string, kind: Kind): string;       // "a/beach.jpg", "jpeg" gives "a/beach-small.jpg"
export function uniqueNames(paths: string[]): string[];
export function makeZip(files: { path: string; bytes: Uint8Array }[]): Blob;   // throws RangeError over 65,534 files or 4 GB
```

- [ ] **Step 1: Write the failing tests**
  - `outName`: `photo.png` holding a JPEG gives `photo-small.jpg`. `.JPEG` gives `.jpg`. `my.file.png` gives `my.file-small.png`. `noext` as WebP gives `noext-small.webp`.
  - `unsafe paths`: `../../x.png`, `/x.png` and `C:\x.png` lose their leading parts. The characters `<>:"|?*` and control characters become `_`.
  - `uniqueNames`: `["A.jpg","a.jpg","a.jpg"]` gives `["A.jpg","a (2).jpg","a (3).jpg"]`. A name that already is `a (2).jpg` never clashes.
  - `zip opens elsewhere`: a zip with folders, `日本語.png`, an emoji name and an empty file is listed and extracted correctly by `tar -xf` on Windows and `unzip` on Linux, with equal bytes.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Zip method 0 (stored), CRC-32, UTF-8 name flag (bit 11), date fixed at 1980-01-01. Build the result with `new Blob(parts)`, so bytes are not copied.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: safe file names and zip download`

### Task 10 (Lane D): Worker pool

**Files:**
- Create: `src/engine/protocol.ts`, `src/engine/pool.ts`
- Test: `test/engine/pool.test.ts` (with a fake worker, no wasm)

**Interfaces:**
- Consumes: everything in `src/engine/types.ts`
- Produces:

```ts
export type ToWorker = { t: 'init'; module: WebAssembly.Module } | { t: 'job'; id: number; file: Blob; settings: Settings; limits: Limits };
export type FromWorker = { t: 'ready' } | { t: 'stage'; id: number; stage: Stage }
  | { t: 'done'; id: number; result: Result } | { t: 'fail'; id: number; code: FailCode; detail?: FailDetail };
export interface WorkerLike { postMessage(m: ToWorker, transfer?: Transferable[]): void; terminate(): void; onmessage: ((e: { data: FromWorker }) => void) | null; onerror: ((e: unknown) => void) | null }
// JobEvents comes from src/engine/types.ts
export class Pool {
  constructor(o: { makeWorker(): WorkerLike; module: WebAssembly.Module; size: number; memoryBudget: number; limits: Limits; events: JobEvents; now?(): number });
  add(id: number, file: Blob, settings: Settings, estimate: { pixels: number; kind: Kind }): void;
  cancel(id: number): void;
  replaceAll(jobs: { id: number; file: Blob; settings: Settings; estimate: { pixels: number; kind: Kind } }[]): void;
}
export function peakBytes(pixels: number, kind: Kind): number;   // JPEG 7, PNG 8.5, WebP 12 bytes per pixel
```

- [ ] **Step 1: Write the failing tests**
  - `never more than size at once`, and order is first in, first out.
  - `memory budget`: two 20-million-pixel WebP jobs with a budget of 300 MB run one after the other. A single job over the budget still runs, alone.
  - `cancel`: a waiting job disappears with no event. A running one ends its worker, a new worker starts, and the next job completes.
  - `no stale results`: `replaceAll` during a run ends busy workers, and no event from an old job arrives afterwards, even if the old worker posts one late.
  - `a crash loses one job`: `onerror` gives `crashed` for that job only, and the next job runs on a new worker.
  - `a crash that reports itself`: after a `fail` message with `crashed` or `out-of-memory`, the worker is also replaced, and the next job succeeds.
  - `stuck job`: with no answer after 20 seconds plus 3 seconds per megapixel, the job fails with `timed-out` and the worker is replaced.
  - `memory is given back`: after a job estimated above 128 MB, the worker is replaced before its next job.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Give every run its own number and ignore messages whose number is not current.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: worker pool with cancel, crash recovery and memory budget`

### Task 12 (Lane E): The screen

**Files:**
- Create: `index.html`, `test/ui/screen.html` (starts the app with the fake engine), `src/style.css`, `src/ui/{app,list,settings,intake,copy,fake-engine}.ts`, `vite.config.ts` (builds both pages; the test page only when `UI_TEST=1`)
- Test: `test/ui/screen.spec.ts` (Playwright, using the fake engine)

**Interfaces:**
- Consumes: `Settings`, `Limits`, `JobEvents`, `Result`, `Stage`, `Note`, `FailCode`, all from `src/engine/types.ts`
- Produces:

```ts
export interface Engine { readonly phone: boolean; readonly limits: Limits; readonly maxFiles: number; add(id: number, file: File, s: Settings): void; cancel(id: number): void; rerunAll(jobs: { id: number; file: File }[], s: Settings): void; events: JobEvents | null }   // startApp sets events and enforces maxFiles
export function startApp(root: HTMLElement, engine: Engine): void;
export function collectFiles(dt: DataTransfer): Promise<{ path: string; file: File }[]>;   // folders included
export function widthFor(before: number, after: number): number;   // font width: 150 - 100 * share saved, kept within 50-150
export function message(code: FailCode, detail: FailDetail | undefined, engine: Pick<Engine, 'phone' | 'limits'>): string;
```

- [ ] **Step 1: Load the frontend-design skill and re-read "The screen" in the spec.** Colours, type and the squeeze effect are fixed there.
- [ ] **Step 2: Write the failing Playwright tests**
  - Dropping 3 files starts work with no further click and shows 3 rows.
  - Every `FailCode` and `Note` shows its text from the table below.
  - Moving the quality slider re-runs once, 300 ms after the last move. Old sizes stay visible until replaced.
  - Dropping a folder with 120 files gives 120 rows. `readEntries` returns at most 100 at a time, so it must be called until empty.
  - Pasting a picture adds a row.
  - The whole flow works with only Tab, Enter, Space and arrow keys.
  - At 320 pixels wide nothing scrolls sideways. axe reports no violations at 320 and 1280.
  - `widthFor(100, 26)` is 76, `widthFor(100, 100)` is 150 and `widthFor(100, 0)` is 50.
  - With reduced motion, the size shows its final width straight away.

| Case | Text |
|---|---|
| `kept` | Already small. Kept yours. |
| `animated-kept` | Moving pictures aren't supported yet. Kept yours. |
| `looks-like-photo` | This looks like a photo. JPEG would be much smaller. |
| `bigger-than-original` | 18% larger than the original. (real number) |
| `heic` | Can't open HEIC yet. Export it as JPEG first. |
| `avif` | Can't open AVIF yet. Try JPEG, PNG or WebP. |
| `unsupported` | Not a picture we can open. Try JPEG, PNG or WebP. |
| `damaged` | This file is damaged and can't be opened. |
| `too-many-pixels`, phone | Too large for this phone (62 megapixels, limit 24). Try it on a computer. |
| `too-many-pixels`, computer | Too large (62 megapixels, limit 48). Make it smaller in another app first. |
| `too-many-bytes` | This file is over 150 MB, the limit here. (or 40 MB) |
| `webp-too-long` | WebP allows 16,383 pixels per side. Choose PNG, or a smaller longest side. |
| `jpeg-too-long` | JPEG allows 65,535 pixels per side. Choose PNG, or a smaller longest side. |
| Too many files, phone | 50 at a time on phones. Drop the rest when these are done. |
| Too many files, computer | 500 at a time. Drop the rest when these are done. |
| `out-of-memory` | Not enough memory. Close other tabs, then try again. |
| `crashed`, `timed-out` | Couldn't finish this one. Try it again on its own. |

- [ ] **Step 3: Build with `UI_TEST=1`, then run `npx playwright test test/ui`.** Expected: FAIL.
- [ ] **Step 4: Implement** with plain TypeScript and no framework. Use `<ul>` for files, real buttons, and one polite live region that announces the batch ("4 pictures done, 5.9 MB smaller"), not each step. On phones the settings are a `<dialog>` at the bottom. Fonts: `@fontsource-variable/anybody` with its width axis, and `@fontsource-variable/atkinson-hyperlegible-next`.
- [ ] **Step 5: Run the tests, then look at screenshots at 320, 768 and 1280 pixels** and compare them with the spec's sketches. Expected: PASS.
- [ ] **Step 6: Commit** `feat: light table screen`

### Task 13 (Lane E): Before and after

**Files:**
- Create: `src/ui/compare.ts`
- Modify: `src/ui/app.ts`, `src/style.css`
- Test: `test/ui/compare.spec.ts`

**Interfaces:**
- Produces: `export function openCompare(before: Blob, after: Blob, name: string, opener: HTMLElement): void`

- [ ] **Step 1: Write the failing tests:** arrow keys move the divider; the slider is announced as "Show original"; Fit and 100% change the scale; Escape closes it and focus returns to the row's Compare button; both object URLs are released on closing; a resized result lines up with its original.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** as a `<dialog>` with two stacked `<img>` elements, the top one cut with `clip-path` driven by a native `<input type="range">`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: compare before and after`

---

## Wave 2: join the lanes

### Task 11: One picture, start to finish

**Files:**
- Modify: `core/src/main.blood`, `core/src/main_tests.blood`
- Create: `src/engine/job.ts`, `src/engine/worker.ts`, `scripts/gate2.mjs`, `docs/results/gate2.md`
- Test: `test/engine/job.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 4-10
- Produces: `export function runJob(codec: Codec, bytes: Uint8Array, s: Settings, l: Limits, onStage: (s: Stage) => void): Promise<Result>`. Throws `JobError { code: FailCode; detail? }`.

- [ ] **Step 1: Write the failing tests** (Node, real module)
  - `screenshot shrinks`: every `screen-*.png` at quality 80 is smaller than the original.
  - `photo in PNG`: a photo saved as PNG at quality 99 gives the `looks-like-photo` note and exact pixels.
  - `kept`: running a result through again with the same settings returns `kept`, with the same bytes.
  - `resized is never swapped back`: shrinking a tiny picture returns the new size, even if the file grew, with `bigger-than-original`.
  - `crash is reported`: a dead codec gives `crashed`, and `out-of-memory` stays `out-of-memory`.
  - `kept has no GPS`: a tiny JPEG with GPS, when kept, has no GPS.
  - `name lies`: PNG bytes from a file called `.jpg` give kind `png`.
  - `sideways photos`: all eight orientations, as JPEG and converted to PNG, match an upright reference made by sharp (SSIM at least 0.95), with no orientation tag left. Use quality-100 sources, so none is kept: a kept JPEG correctly keeps its tag.
  - `P3 stays P3`, and `CMYK profile is dropped`.
  - `thin picture`: 1 by 20,000 works as PNG and JPEG, and as WebP throws `webp-too-long`.
  - `resize`: `maxEdge` 100 on 400 by 200 gives 100 by 50. It never enlarges, and no side falls below 1.
  - `grew`: a tiny JPEG converted to PNG gives `bigger-than-original`.
  - `too many pixels`: throws with `detail.megapixels`, before opening.

- [ ] **Step 2: Run `npm run check`.** Expected: FAIL.
- [ ] **Step 3: Extend `sq_encode`** to follow the spec's format table. PNG below 100: try `palette.exact`, else `palette.choose(img, max_error(quality))` then `palette_map.apply` with strength 0 when `is_flat`, otherwise 10. Lossless candidates are `png_out.write_truecolour` and `image.png_encode`. Return the smallest. Set looks-like-photo when there is no exact palette and `choose` gave `.None`. WebP: the same palette step, then `to_image` and `webp_encode`. JPEG: add `jpeg_opt.optimise`, and use the plain JPEG if it gives `.None`.
- [ ] **Step 4: Implement `runJob`** in this order: size limit, `sniff`, `inspect`, pixel limit, `readMeta`, animated check (return `stripPrivate`), open, resize, turn, side limits (WebP 16,383, JPEG 65,535), encode, `addMeta`, then the kept rule. The kept rule applies only when the output kind equals the source kind and the size did not change: unless the result is at least 2% smaller than `stripPrivate(original)`, return that instead. When the kind or size did change and the result is larger, add `bigger-than-original`. Turn the pixels when the source is JPEG or the format changes; otherwise pass `orientation` to `addMeta`. `maxEdge` applies to the longer side, so the order of resize and turn does not matter. Error mapping: `internal` becomes `crashed`, `too-big` becomes `too-many-pixels`, and the rest keep their names. `worker.ts` maps messages to `runJob` and catches everything, including rejected promises, so each job always gets `done` or `fail`.
- [ ] **Step 5: Run `npm run build:core` and `npm run check`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: full compression pipeline`
- [ ] **Step 7: Gate 2.** `gate2.mjs` compares ours with `sharp(...).png({ palette: true, quality: 80, effort: 10 })` on the ten screenshots, with both SSIMs in the table. Pass: total size at most 1.05 times sharp's, average SSIM no lower than sharp's. Also report, without a pass mark: module size (the owner sets the final limit here); JPEG size against sharp's `mozjpeg: true` at matching SSIM, and milliseconds per megapixel.
- [ ] **Step 8: STOP. Save the real table in `docs/results/gate2.md`, commit it, and show the owner.** If it fails, go back to Task 6's tuning before starting Task 14.

### Task 14: Connect the screen to the engine

**Files:**
- Create: `src/ui/engine.ts`, `src/main.ts`
- Modify: `src/ui/app.ts` (saving), `vite.config.ts`
- Test: `test/e2e/flow.spec.ts`

**Interfaces:**
- Consumes: `Pool`, `readSize`, `sniff`, `Engine`, `startApp`, `makeZip`, `outName`, `uniqueNames`
- Produces: `export function createEngine(module: WebAssembly.Module, makeWorker: () => WorkerLike, phone: boolean): Engine`. It gets each job's `estimate` from `readSize` on the file's first 256 KB, and assumes the full pixel limit when that gives `null`. `npm run build` writes the finished site to `dist/`.

- [ ] **Step 1: Write the failing end-to-end tests**, in Chromium, Firefox and WebKit against `dist/`:
  - Drop a photo, a screenshot and a text file: two results and one plain error. Save one, then save all, and check both downloads with sharp.
  - Two files with the same name in different folders are both in the zip.
  - Change quality while 10 files are running: every final row matches the new setting.
  - A forced worker crash: that row shows its message, the rest finish, and its Try again button works.
  - 51 files on a phone: the first 50 run and the page says "50 at a time on phones. Drop the rest when these are done." (501 on a computer gives the matching text)

- [ ] **Step 2: Run `npm run build` and `npx playwright test test/e2e`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Workers must start from a `blob:` address so they follow the page's security policy: use Vite's `?worker&inline` with `worker.format: 'iife'`. Create the first worker only when the first picture arrives, never at page load: a worker keeps the security policy that was in force when it was created, and Task 15's lock must come first. "Phone" means `matchMedia('(pointer: coarse)').matches`. Pool size, memory budget and limits come from the spec's table. Keep originals as `File` objects, not in memory, and use small thumbnails.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: working compressor from drop to download`

---

## Wave 3: two agents at once

### Task 15: Privacy lock and offline use

**Files:**
- Create: `src/privacy.ts`, `public/sw.js`, `public/_headers`, `src/ui/how-to-check.ts`, `scripts/sw-files.mjs`
- Modify: `index.html`, `src/main.ts`, `src/ui/app.ts` (update notice), `vite.config.ts`, `package.json` (`build` runs `sw-files.mjs` last)
- Test: `test/e2e/privacy.spec.ts`

**Interfaces:**
- Produces: `export function lockNetwork(): void`, called after the module and fonts load and before the drop area is switched on.

- [ ] **Step 1: Write the failing tests** in all three browsers
  - After the page is ready, compressing and saving 3 files makes 0 network requests.
  - After the lock, `fetch('/')` fails in the page and inside a worker.
  - Reloading offline works, and a picture still compresses.
  - A file with accented and Japanese letters in its name also causes 0 requests.
  - A new version shows "New version ready. Reload" and never reloads by itself.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Starting policy, in a `<meta>` tag and in `_headers`:

```
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; form-action 'none'; base-uri 'none'
```

  The lock adds a second `<meta>` policy: `connect-src 'none'; img-src blob:; font-src 'none'`. Load every font file before it, or an accented file name would try to fetch another one. Add the starting `<meta>` policy when building, not in the development server. `_headers` also sets `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. `sw-files.mjs` writes the list of built files and a version (a hash of that list) into `dist/sw.js`, because Vite's file names change with each build. The service worker stores those files at install and answers only from that store. Start it before the lock. The "How to check" text tells people to turn on airplane mode and try it, and makes no absolute promise.
- [ ] **Step 4: Run them.** Expected: PASS. If the lock fails in Firefox or WebKit, keep the zero-requests test, tell the owner, and word the page to match what is true.
- [ ] **Step 5: Commit** `feat: network lock and offline use`

### Task 16: Automatic checks

**Files:**
- Create: `.github/workflows/check.yml`, `test/core/fuzz.test.ts`, `test/core/golden.test.ts`, `test/core/golden.json`

**Interfaces:**
- Consumes: every npm script

- [ ] **Step 1: Write the two tests.** `fuzz`: 10,000 damaged files through `runJob`, seed 20270101, or `FUZZ_MINUTES` when set; no traps and none over 5 seconds. `golden`: SHA-256 of each output for the test pictures at quality 80, with the compiler and Clang versions beside them. `golden.json` holds one set per compiler and Clang version. CI fails if its own set is missing, so the check can't be skipped quietly. On a PC with no matching set, it says so and passes.
- [ ] **Step 2: Write the workflow** for `ubuntu-24.04` with `contents: read`:
  1. Check out, set up Node 24, `npm ci`. Pin each action to a commit.
  2. Install Clang and LLD 23.1.8 or later from apt.llvm.org, checking the key's fingerprint. Set `BLOOD_CC` and `BLOOD_WASM_LD`.
  3. Download `blood-0.0.28-linux-x86_64.tar.gz` and check it against SHA-256 `6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b`. Install with `install.sh --version 0.0.28 --archive … --checksums …`.
  4. `npm run build:core` with an empty `BLOOD_CACHE_DIR`, twice. The two files must be identical.
  5. `node scripts/size.mjs build/release.wasm --max-gzip 300000`
  6. `npm run check`, `npm run build`, then Playwright. WebKit runs in a second job on macOS, using the module built in the first.
  7. Upload `build/core.wasm` and `dist/`. The published module always comes from this job, never from a PC.
  8. Nightly: `FUZZ_MINUTES=10`.
- [ ] **Step 3: Check it.** Run both tests locally. Expected: PASS. The workflow itself can only be proven on GitHub, so ask the owner before creating a repository or pushing.
- [ ] **Step 4: Commit** `ci: build, size, fuzz and browser checks`

---

## Wave 4: finish

### Task 17: Honest numbers, README and release check

**Files:**
- Create: `README.md`, `docs/results/benchmark.md`, `docs/release-checklist.md`

- [ ] **Step 1: Measure** the module from CI. Record its gzip and Brotli size against the spec's rival table, and per-picture size, SSIM and time against sharp's palette PNG and MozJPEG. Include every loss.
- [ ] **Step 2: Write the README:** what it does, how to check the privacy claim, what it can't do, how to build it, the numbers with their limits, and licences. Beside the size comparison, say that the rivals' modules do more.
- [ ] **Step 3: Write the release checklist:** a real iPhone (24-megapixel photo, saving to Files, airplane mode), a real Android phone, the zip opened in Windows Explorer and macOS Finder, and a VoiceOver or NVDA pass.
- [ ] **Step 4: Run the superpowers:verification-before-completion skill,** then a whole-project code review by a fresh agent.
- [ ] **Step 5: Commit** `docs: measured results and release checklist`
- [ ] **Step 6: Ask the owner** about the final name and where to publish. The spec's research favours Cloudflare Pages, because GitHub Pages can't set security headers. Publish only on their yes.

---

## Ideas for version 2, in order

1. Progressive JPEG. It can reuse Task 7's reader and closes part of the gap to MozJPEG.
2. HEIC on Safari, with a warning where the browser alters pixels.
3. Keeping camera details, as an option.
4. "Fit under this size".
5. AVIF, by loading an existing codec only when asked for.
