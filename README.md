<p align="center">
  <a href="https://rafsan619.github.io/bloodpix/"><img src="docs/images/banner.webp" alt="Bloodpix: smaller pictures, made in your browser. Ten screenshots went from 1,459 KB to 425 KB." width="100%"></a>
</p>

<h3 align="center"><a href="https://rafsan619.github.io/bloodpix/">Open Bloodpix</a></h3>
<p align="center">Free, no account, nothing to install.</p>

<p align="center">
  <a href="https://github.com/rafsan619/bloodpix/actions/workflows/check.yml"><img src="https://github.com/rafsan619/bloodpix/actions/workflows/check.yml/badge.svg" alt="Checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-8E1B4F" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/core-298_KB_gzipped-17324D" alt="Core: 298 KB gzipped">
  <img src="https://img.shields.io/badge/uploads-none-1F6B4F" alt="Uploads: none">
</p>

**Drop in pictures, or a whole folder, and get smaller ones back.** The work is done on your own device, by a small WebAssembly module written in [Blood](https://github.com/anomalyco/blood), a brand-new programming language. There is no server to send anything to.

<p align="center">
  <img src="docs/images/demo.webp" alt="Five pictures are dropped on the page, shrink within a second, are redone at a lower quality, and one is compared with its original." width="880">
</p>

## What you get

- **Much smaller screenshots and graphics.** Ten test screenshots came out 71% smaller at the default quality.
- **Hundreds of pictures at once,** folders included, saved one by one or as a single zip.
- **Spots photos saved as PNG,** and turns one into a far smaller JPEG with a click. You can go back just as fast.
- **Compare before you save,** with a slider over both pictures.
- **Private details removed.** Location, camera and author are taken out of every picture.
- **JPEG, PNG and WebP,** in and out, with resizing.
- **Works offline** once you have opened it.
- **Never a bigger file,** unless you asked for another format or size, or the picture still held parts someone had erased.

<p align="center">
  <img src="docs/images/compare.webp" alt="A map compared before and after, with a divider in the middle" width="66%">
  <img src="docs/images/phone.webp" alt="The same app on a phone" width="26%">
</p>

## Don't trust it, check it

Plenty of sites say your files stay with you. Here you can see for yourself:

1. Open [the page](https://rafsan619.github.io/bloodpix/) and let it load.
2. Turn on airplane mode.
3. Drop some pictures. They still get smaller.

Before it takes the first picture, the page also adds a security rule that stops it from uploading, downloading or loading anything more. A page can add such a rule but never remove it. Our tests start a server that writes down every request, try some twenty ways to reach it from the page and its workers, and expect it to hear nothing, in Chromium, Firefox and WebKit ([privacy.spec.ts](test/e2e/privacy.spec.ts)).

No rule can stop a page from sending you to another address, or from using WebRTC, the technology behind video calls. This page does neither, and the code is here to read. Browser extensions can see the sites you visit, whatever a page does.

## The numbers, losses included

Measured at quality 80. Every picture is listed in [Gate 2](docs/results/gate2.md) and summed up in the [benchmark](docs/results/benchmark.md).

| Compared with | Result |
|---|---|
| The originals, ten screenshots | **71% smaller** |
| [sharp](https://sharp.pixelplumbing.com), a leading image library, on its best settings at equal quality | **6% smaller** on those ten, **4% smaller** on 19 others |
| [MozJPEG](https://github.com/mozilla/mozjpeg), ten photos at equal brightness detail | About the same size. MozJPEG keeps colour slightly better |
| The jSquash and Squoosh modules for the same jobs | 298 KB against 434 KB gzipped. They do more: stronger JPEG and lossy WebP |

sharp still wins on some pictures, by up to 12%. And a photo saved as PNG shrinks far less than it would as a JPEG, so Bloodpix offers that with one click. Ten photos saved as PNG came out 86 to 94% smaller that way.

## Next to other tools

| | Bloodpix | [Squoosh](https://github.com/GoogleChromeLabs/squoosh) | [TinyPNG](https://tinypng.com) | [MAZANOKE](https://github.com/civilblur/mazanoke) |
|---|---|---|---|---|
| Files stay on your device | Yes | Yes | No, uploaded | Yes |
| Many pictures at once | Yes | One at a time | Yes | Yes |
| Reduces PNG colours | Yes | Yes | Yes | Not checked |
| AVIF or JPEG XL | No | Both | Both | AVIF in |
| HEIC | No | No | In | In |
| Price | Free | Free | Free up to 20 pictures, 5 MB each | Free |

Checked on 1 January 2027. If you need AVIF or HEIC, use one of the others.

## Run it yourself

You need [Node 24](https://nodejs.org), Blood 0.0.28, and Clang with `wasm-ld`. [Windows setup](docs/setup-windows.md) takes you through it; for Linux, follow the steps in [check.yml](.github/workflows/check.yml).

```sh
git clone https://github.com/rafsan619/bloodpix.git
cd bloodpix
npm ci
npm run build      # the finished site, in dist/
npx vite preview   # open it
```

No compiler? Every green [check](https://github.com/rafsan619/bloodpix/actions/workflows/check.yml) has the finished site attached as `site`. Unpack it and serve the folder with any web server.

## How it works

```mermaid
flowchart LR
  A[Your pictures] --> B[Page]
  B --> C[Workers, 1 to 4]
  C --> D[Blood module]
  D --> C
  C --> E[Private details removed]
  E --> F[Save or zip]
```

Each worker handles one picture at a time in its own copy of the module, which can reach nothing outside itself. If a damaged file breaks it, you lose that one picture and not the batch.

Most of the saving on screenshots comes from picking up to 256 colours that look right, and then packing them well. **[How it works](docs/how-it-works.md)** explains that with the mistakes we made on the way, like the red badge that turned brown.

| Folder | What is in it |
|---|---|
| [`core/`](core/src) | The Blood module: colour reduction, PNG writing, JPEG code tables |
| [`vendor/image/`](vendor/image/ORIGIN.md) | Blood's own image library, copied, with small changes |
| [`src/engine/`](src/engine) | Background workers, and the steps for one picture |
| [`src/files/`](src/files) | File types, metadata, names, zip |
| [`src/ui/`](src/ui) | The page |
| [`test/`](test) | Tests, and the [test pictures](test/corpus/SOURCES.md) |

## How it is tested

GitHub builds every change twice, compares the two byte for byte, and checks it on Linux and macOS in three browser engines. That includes 10,000 damaged files and the exact bytes of every test picture, and results are opened in decoders other than our own. Each night, GitHub looks for crashes with new damage for ten minutes more.

## Known limits

- No AVIF, JPEG XL or HEIC. WebP is always saved without loss, after reducing colours where that looks good enough.
- Moving pictures come back as they were, without their private details.
- Camera details can't be kept, even if you want them.
- CMYK pictures, and a rare kind of PNG when converted, can shift slightly in colour.
- Something hidden on purpose inside the compressed data of a file that comes back unchanged is not found.
- Pictures up to 48 megapixels on a computer and 24 on a phone. It has not been tried on real phones yet, and the largest may run out of memory there.
- Blood is pre-alpha. Its version is fixed here, and its module runs sealed off, but don't build a bank on it.

## Help out

Found a picture that comes out wrong, or bigger than it should? That is the most useful thing you can send. See [CONTRIBUTING.md](CONTRIBUTING.md), which also lists good first things to work on. For security problems, see [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Third-party code is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The fonts, Anybody and Atkinson Hyperlegible Next, are under the SIL Open Font License 1.1, and the test photos are [CC0](test/corpus/SOURCES.md).

Bloodpix is an independent project. It is not part of the Blood language, and not affiliated with the people who make it.
