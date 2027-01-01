# Squeeze: design

**Status:** built. Written before the code, and kept up to date where measurements changed a decision. "Squeeze" is a working name.
**Checked against:** Blood v0.0.28, on 1 January 2027.

## In plain words

Squeeze is a web page. You drop pictures on it and get smaller ones back. The pictures never leave your device. The part that does the shrinking is written in Blood and runs inside the browser.

It should be best at one thing: **making PNG screenshots and graphics much smaller**. Photos (JPEG) and WebP also work, but they are not where it wins.

## Why this, and why PNG first

- Browsers already re-save JPEGs for free, and Chrome also optimises its JPEG code tables, which Blood's encoder does not do yet. A Blood JPEG tool with no extra work would be *worse* than what Chrome gives away.
- Browsers have no built-in way to reduce a PNG's colours. That step is where TinyPNG-style savings come from. One GitLab screenshot went from 134 KB to 42 KB this way.
- Squoosh handles one picture at a time, and its request for batch support has been open since March 2024. TinyPNG uploads your files.
- Safari cannot save WebP. A small encoder of our own fills that gap.

"Private and does batches" is not new by itself (MAZANOKE and Squish do it). The combination we are aiming for is strong PNG savings, a small download, and a privacy claim people can check.

## Goals

1. PNG screenshots come out within 5% of the size `sharp`'s palette mode gives, at equal or better SSIM.
2. The Blood module is clearly smaller than the existing ones. The first target, 180 KB after Brotli, proved out of reach at Gate 1, so the final limit, set at Gate 2, is 300 KB after gzip. The matching jSquash and Squoosh modules add up to about 359 KB (table below).
3. A picture never comes back bigger unless the person asked for a different format or size. If it does, its row says so.
4. After the page has loaded, it makes no network requests while working. It also works offline.
5. Someone who has never heard of "lossy" can use it without reading anything.

## Not in version 1

AVIF or JPEG XL output, lossy WebP, HEIC or AVIF input, animation, SVG, progressive JPEG, keeping camera details (EXIF), accounts, analytics, a desktop app, and a "compress to exactly 200 KB" mode.

HEIC is left out because only Safari can open it, and reading pixels back through a browser canvas can alter them. The page says so plainly when someone drops one.

## What would make this a failure

- A picture comes back with shifted colours, turned sideways, or still carrying GPS data.
- We claim a size or speed advantage that we did not measure.
- One bad file breaks the rest of the batch.

## Approaches considered

| | A. Blood opens and saves pictures | B. Browser opens, Blood only saves | C. Existing Rust/C++ codecs |
|---|---|---|---|
| Download | Medium | Smallest | Largest |
| Exact pixels | Yes | No: canvas loses detail in see-through areas, and privacy modes add noise | Yes |
| Risk | Pre-alpha language reads untrusted files | Same, but less code | Low |
| Shows off Blood | Fully | Partly | Not at all |

**Recommended: A.** Correct pixels matter more than a slightly smaller download, and the browser sandbox contains the risk. **C is the fallback** if the first checkpoint fails. The page, zip, metadata and worker code stay the same in all three, so little is wasted.

## How it fits together

```
 Page (TypeScript)                   Worker x 1-4                  Blood module (wasm)
 drop, list, compare, save   --->    one picture at a time   --->  open, resize, turn,
 zip, settings               <---    metadata, keep-original <---  reduce colours, save
```

- **Page:** what people see. Never touches pixels.
- **Workers:** each has its own copy of the module and handles one picture at a time. A crash loses one picture, not the batch.
- **Blood module:** no access to files, network or page. It is given bytes and gives bytes back.

### What Blood already gives us (MIT licence)

`image.decode`, `inspect`, `resize_with_cap`, `flatten_rgba`, `jpeg_encode`, `jpeg_encode_420`, `png_encode`, `webp_encode` (lossless; it switches to a palette by itself at 256 colours or fewer), and `std.compress.deflate.deflate_zlib_level` with levels 0 to 9.

### What we write in Blood

1. **Colour reduction.** Built from published methods: variance-based splitting (Wu, 1991), k-means refinement (Lloyd), nearest-colour search (Orchard, 1991), and Floyd-Steinberg dithering (1976). libimagequant is GPL or commercial, so nobody working on this may read or port its source.
2. **A palette PNG writer.** Blood can read these but not write them.
3. **A JPEG table optimiser.** Rewrites our own JPEG with code tables that fit the picture. No quality change. Expected saving is 2 to 8%, which is an estimate.
4. **Turning** pictures to match their EXIF orientation.

### What each format does

| Output | Quality 1-99 | Quality 100 |
|---|---|---|
| PNG | Smallest of: exact palette, reduced palette if it meets the quality target, lossless | Smallest of exact palette and lossless |
| WebP | Smaller of: reduced palette if it meets the target, lossless. Both saved as lossless WebP | Lossless WebP |
| JPEG | On white, 4:2:0 below 90 and 4:4:4 from 90, then optimised tables | Same, 4:4:4 |

If 256 colours miss the quality target but their error is at most 10310, all 256 are used anyway. Without this, a small step in quality could more than triple the file. Above 10310 the picture is probably a photo. It is saved losslessly.

**Photos saved as PNG.** A row says "This looks like a photo. JPEG would be much smaller." with a **Save as JPEG** button when the new PNG is still big for its size:

| The PNG was saved | Counts as a photo from | Why there |
|---|---|---|
| Losslessly, with too many colours | 1 byte per pixel | A smooth drawing has too many colours too, but its file is tiny |
| With 256 colours, below quality 90 | 0.35 bytes per pixel | At quality 80 our test photos are above 0.45, and pages with photos on them below 0.27. From 90 a JPEG can be as large |

If any pixel is not solid, the row adds that clear parts would turn white. The button changes only that row, saves the JPEG as soon as it is made, and puts it in the zip. **Back to PNG** undoes it at once. Choosing a format for all pictures replaces it.

**Quality target for colour reduction** (largest allowed mean squared error per channel, in thousandths; straight-line steps in between). Tuned on the ten test screenshots, see [palette-tuning.md](results/palette-tuning.md). A pixel counts 4 times for each of its four neighbours with the same colour, because a changed colour shows most in even areas. Small details that would clearly change colour, such as a red badge, get their own place in the palette while there is room.

| Quality | 0 | 10 | 20 | 30 | 40 | 50 | 60 | 70 | 80 | 90 | 100 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Max error | 71290 | 50470 | 35730 | 25290 | 17910 | 12680 | 8970 | 6350 | 4500 | 3190 | 2260 |

### Rules that protect people's pictures

- **Kept originals.** If no resize or format change was asked for and the result is not at least 2% smaller, return the original with private details removed. The one exception is the next rule.
- **Erased colours.** A fully clear pixel can still hold the colour of what someone erased. These colours are never written to a new file. If a PNG or lossless WebP holds more than one such colour, the original is not kept: our file is returned even when it is larger, and its row says so. A single colour under every clear pixel is common and shows nothing, so it doesn't count. Not covered when kept: lossy WebP, where such colours are always left over from saving, and animated files.
- **Private details** (EXIF including GPS, XMP, IPTC, comments, and anything hidden after the end of the picture) are always removed, also from kept originals.
- **Colour profiles** are copied across when they are RGB profiles of at most 16 MB. CMYK and grey profiles are dropped, because the output pixels are RGB.
- **Orientation.** For JPEG sources and format changes, the pixels are turned. For PNG to PNG and WebP to WebP, a minimal orientation tag is carried over, so the picture looks the same wherever the original did.
- **Animated PNG and WebP** are returned unchanged apart from private details, with a note. A PNG that has only one frame, or announces its frames after the pixels, is a still picture.
- **File type** is decided by the bytes, never by the name.

### Limits

| | Phone or tablet (coarse pointer) | Computer |
|---|---|---|
| Pixels | 24 million | 48 million |
| File size | 40 MB | 150 MB |
| Files per batch (extra files are left out, with a message) | 50 | 500 |
| Workers | 1 | processor threads minus 1, between 1 and 4 |
| Total estimated memory | 300 MB | 1 GB |

Blood's library has a hard stop at about 67 million pixels. One side can be at most 16,383 pixels in WebP and 65,535 in JPEG.

Memory for one picture is estimated as twice its file size, plus this much per pixel by the format it is saved as: JPEG 12 bytes, PNG 17, WebP 21. The most measured, without the file, was 12.1, 16.6 and 20.1. A picture that needs more than the total runs alone, in a new worker that is ended afterwards. The phone numbers are estimates until tested on a real iPhone.

### Known limits

- **PNG colour chunks.** A PNG can describe its colours with gAMA, cHRM or cICP chunks instead of a profile. JPEG and WebP have no place for these, so converting such a file loses them and its colours can shift. These files are rare. For version 2: build a small profile from those chunks.
- **CMYK pictures** are converted to RGB without colour management, so their colours are approximate.

### Privacy that can be checked

- The security policy allows only the page's own files.
- Once the module and fonts have loaded, the page adds a second policy that blocks all connections, **before** it accepts any picture. This worked in a Chromium 156 test. Firefox and Safari still need checking.
- The page says: "Turn on airplane mode and try it." It does not say leaks are impossible, because browser extensions are outside our control.

## The screen

Compression starts as soon as pictures arrive. There is no Start button. Defaults: quality 80, same format, original size.

```
COMPUTER
+----------------------------------------------------------------+
| Squeeze        Your pictures stay on this device  [How to check]|
+----------------------------------------------+-----------------+
| Drop pictures or folders here, or [Choose]   | Quality      80 |
+----------------------------------------------+ smaller --o- finer
| [img] beach.jpg   4.2 MB  1.1 MB   74% less  | Format          |
|                   [Compare] [Save]           | [Same as now v] |
| [img] logo.png    Already small. Kept yours. | Longest side    |
| [img] trip.jpg    Resizing      [Cancel]     | [Original    v] |
| [img] scan.heic   Can't open HEIC yet. [Why] |                 |
+----------------------------------------------+-----------------+
| 4 pictures, 5.9 MB smaller                    [Save all as zip]|
+----------------------------------------------------------------+

PHONE
+------------------------+
| Squeeze       Settings |
| [ Choose pictures ]    |
| [img] beach.jpg        |
| 4.2 MB  1.1 MB         |
| [Compare]      [Save]  |
|------------------------|
| 5.9 MB smaller         |
| [ Save all as zip ]    |
+------------------------+
```

**Look: a photographer's light table.** Cool, bright and flat. Pictures sit in white slide mounts. No shadows, gradients or rounded card grid.

| Name | Hex | Used for |
|---|---|---|
| Table | `#DCE8EE` | Background |
| Mount | `#FFFFFF` | Slide frames, settings panel |
| Ink | `#17324D` | Text |
| Beet | `#8E1B4F` | Buttons and links (a quiet nod to Blood) |
| Amber | `#F2B93B` | Warnings, always with ink text |
| Moss | `#1F6B4F` | Savings |

**Type:** Anybody (variable width) for the name and file sizes, Atkinson Hyperlegible Next for everything else. Both are under the open OFL licence and served from our own site. Everything is left-aligned.

**The one memorable moment:** the new file size physically narrows as the file shrinks, using the font's width setting. A 74% saving looks squeezed. A kept file does not move. With reduced motion on, it appears already narrowed.

**Wording:** plain verbs, no jargon. Errors say what to do: "Too large for this phone (62 megapixels, limit 24). Try it on a computer."

**Accessibility:** works by keyboard alone, 44-pixel touch targets, a spoken summary per batch rather than per step, no meaning carried by colour alone, usable at 320 pixels wide.

## Sizes to beat (measured 1 January 2027, bytes after Brotli)

| Job | Module | Size |
|---|---|---:|
| Save JPEG | @jsquash/jpeg 1.6.1 `mozjpeg_enc.wasm` | 49,581 |
| Open JPEG | same, `mozjpeg_dec.wasm` | 52,783 |
| Open and save PNG | @jsquash/png 3.1.2 | 72,055 |
| Optimise PNG | @jsquash/oxipng 2.3.0, single-threaded | 64,077 |
| Reduce colours | Squoosh `imagequant.wasm` (commit e8d35e0) | 25,682 |
| Save WebP | @jsquash/webp 1.6.0 `webp_enc.wasm` | 94,540 |
| **Total** | | **358,718** |

These do somewhat more than ours (MozJPEG's stronger JPEG, lossy WebP), so any published comparison must say that. Blood's own "25 to 27% smaller than Rust" figure covers text, JSON and hashing code, not images, so we don't use it.

## Checkpoints

**Gate 1, before any screen work: does Blood work for this?** All must hold on Windows, and on Linux too when that can be run:

1. The module builds with Blood 0.0.28 and asks for nothing from the browser (zero imports).
2. 20 test pictures come back valid in two unrelated decoders. PNG is pixel-exact. JPEG at quality 80 is as good as the usual library at the same settings, for each photo.
3. A 12-megapixel JPEG takes at most 3 seconds.
4. The module is at most 300 KB after gzip.
5. Memory stays flat over 1,000 calls, and 10,000 damaged files cause no crash.

**If it fails:** switch to approach C and keep everything else.

**Gate 2, after colour reduction: is it good enough to be worth using?** Goals 1 and 2 are met. **If it fails:** fix the colour reduction before building further, or drop the claim.

## Biggest risks

| Risk | What we do |
|---|---|
| Blood changes and breaks our code (five releases in five days) | Pin 0.0.28. Upgrade on purpose, on a branch |
| Fetching Blood libraries fails on Windows (open issue 13748) | Keep a copy of the image library in our project |
| A compiler fault silently damages pictures | Fixed compiler versions, and every test output is checked by other decoders |
| Blood's memory-safety checks have known gaps | Module has no outside access, runs in a worker with a time limit, and is replaced after any crash |
| Photos lose to MozJPEG | Don't claim otherwise. Progressive JPEG is the first item for version 2 |
| Build tools fill the disk | Limit Blood's cache to 3 GB and skip the large Visual Studio download |

## Left to the builder

Internal names inside a file, CSS structure, exact spacing, and small wording changes that keep the meaning.

## Sources

Blood [image library](https://github.com/anomalyco/blood/tree/v0.0.28/pkg/image), [WebAssembly guide](https://github.com/anomalyco/blood/blob/v0.0.28/docs/guide/ffi.md), [Windows guide](https://github.com/anomalyco/blood/blob/v0.0.28/docs/windows-bootstrap.md), [size benchmark](https://github.com/anomalyco/blood/blob/v0.0.28/bench/wasm/README.md), [issue 13748](https://github.com/anomalyco/blood/issues/13748). [Squoosh batch request](https://github.com/GoogleChromeLabs/squoosh/issues/1406). [GitLab screenshot test](https://about.gitlab.com/blog/2020/01/30/simple-trick-for-smaller-screenshots/). [Safari WebP decision](https://bugs.webkit.org/show_bug.cgi?id=226950). [libimagequant licence](https://github.com/ImageOptim/libimagequant). [jSquash](https://github.com/jamsinclair/jSquash).
