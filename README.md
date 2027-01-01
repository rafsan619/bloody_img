# Squeeze

Make pictures smaller in your browser. Nothing is uploaded: the work is done on your own device, by a small WebAssembly module written in [Blood](https://github.com/anomalyco/blood).

"Squeeze" is a working name.

## What it does

- Shrinks JPEG, PNG and WebP pictures, one or hundreds at a time, folders included.
- Resizes, and converts between the three formats.
- Lets you compare before and after, and saves pictures one by one or together as a zip.
- Removes location, camera and author details from every picture.
- Never gives back a bigger file, unless you asked for another format or size, or the picture still held parts someone had erased.
- Works without a connection once it has been opened.

It is best at screenshots, drawings and other graphics saved as PNG.

## Check the privacy claim yourself

Open the page, turn on airplane mode, and drop some pictures. They still get smaller.

After loading, the page adds a security rule that blocks all its own connections, before it takes any picture. The tests start a server that writes down every request, try to reach it from the page and from its workers, and expect it to hear nothing ([privacy.spec.ts](test/e2e/privacy.spec.ts)). Browser extensions are outside the page's control.

## What it can't do

- Save AVIF or JPEG XL, or save lossy WebP. WebP is always saved without loss, after reducing colours when that looks good enough.
- Open HEIC or AVIF.
- Shrink moving pictures. They come back as they were, without their private details.
- Shrink photos as well as MozJPEG. It comes close, but MozJPEG keeps colour a little better at the same size.
- Shrink a photo saved as PNG by much. It keeps those exact and suggests JPEG.
- Keep camera details, if you want to keep them.
- Convert colours perfectly in two rare cases: CMYK pictures, and PNGs that describe their colours without a profile when they are turned into another format.
- Remove something hidden on purpose inside the compressed picture data of a file it returns unchanged.

On a phone, very large pictures may run out of memory: the limit is 24 megapixels there and 48 on a computer.

## How well it works

Measured at quality 80. Details, including every loss: [Gate 2](docs/results/gate2.md), [Gate 1](docs/results/gate1.md), [benchmark](docs/results/benchmark.md).

| | Result |
|---|---|
| Ten screenshots | 71% smaller than the originals |
| The same ten against [sharp](https://sharp.pixelplumbing.com), on fair settings and at equal quality | 6% smaller |
| 19 other pictures against sharp, the same way | 4% smaller |
| Module | 298 KB after gzip |

The matching jSquash and Squoosh modules add up to 434 KB after gzip. They also do more: stronger JPEG and lossy WebP.

## Build it

You need Node 24, Blood 0.0.28, and Clang with wasm-ld. On Windows, follow [docs/setup-windows.md](docs/setup-windows.md). For Linux, the steps are in [check.yml](.github/workflows/check.yml).

```sh
npm ci
npm run build      # the finished site, in dist/
npx vite preview   # try it
```

| Command | What it does |
|---|---|
| `npm run check` | Builds the module and runs the Blood, type and Node tests |
| `node scripts/browser-tests.mjs chromium` | Browser tests. First run `npm run build:release`, then `npx vite build` with `UI_TEST=1` set |
| `npm run gate1`, `npm run gate2` | The measurements above |

GitHub runs all of it on every change, on Linux and macOS, in Chromium, Firefox and WebKit. Publish the `site` files from there, not from your own computer.

## How it fits together

| Folder | What is in it |
|---|---|
| `core/` | The Blood module: colour reduction, PNG writing, JPEG code tables, turning |
| `vendor/image/` | Blood's image library, copied, with [small changes](vendor/image/ORIGIN.md) |
| `src/engine/` | Background workers and the steps for one picture |
| `src/files/` | File types, metadata, names, zip |
| `src/ui/` | The page |
| `docs/superpowers/` | The design and the build plan |

Blood is a very young language and changes often, so its version is fixed. The [design](docs/superpowers/specs/2027-01-01-image-compressor-design.md) explains the choices and the known risks.

## Licences

Third-party code and its licences are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The fonts, Anybody and Atkinson Hyperlegible Next, are under the SIL Open Font License 1.1. The built site carries all of this in `licences.txt`. The photos in `test/corpus` are CC0, see [their sources](test/corpus/SOURCES.md).

Squeeze's own code has no licence yet.
