# Notes on Gate 1

The numbers are in [gate1.md](gate1.md), written by `npm run gate1`.

**Two limits were changed by the owner after the first run**, which failed both. Module size went from 250,000 to 300,000 bytes after gzip. JPEG quality went from "SSIM of at least 0.95" to "as good as the usual library at the same settings". The reasons are below.

## JPEG quality: one photo of ten missed the first limit

`photo-tokyo.jpg` scores 0.9473, and 0.95 was needed. libjpeg-turbo, the usual JPEG library, gives the same score at the same settings on all ten photos, and its files are 18 bytes smaller each time. So this is what JPEG at quality 80 does to that photo, not a fault in Blood.

## Module size: 42 KB over the first limit

All measured with `scripts/size.mjs`.

| Version | After gzip | After Brotli |
|---|---:|---:|
| First build | 340,669 | 275,334 |
| Without readers for formats we refuse | 305,920 | 248,681 |
| Also shrunk with wasm-opt (current) | 292,479 | 242,779 |
| Current, without opening lossy WebP | 262,359 | 218,731 |
| Current, with only the simple resize code | 255,099 | 214,264 |
| Both of those cuts | 226,049 | 190,266 |

The last three were measured in a separate copy and are not in the project. The simple resize code is not usable as it stands: shrinking a 12-megapixel photo to 1,600 pixels takes 14.9 seconds instead of 0.18. So no cut tried so far gets under the limit at an acceptable cost.

The first Gate 2 limit was 180,000 after Brotli. With colour reduction and the JPEG optimiser still to add, that is out of reach without larger cuts, so the final limit will be set at Gate 2.

For scale, the matching jSquash and Squoosh modules total 434,460 bytes after gzip and 358,718 after Brotli. They also do more than this module does today.

## How it was measured

- SSIM compares full-size pictures. The library's default shrinks them first, and it gave a photo saved at quality 15 a score of 0.975.
- SSIM only sees brightness, so colour has its own row.
- Colours are compared as stored, ignoring colour profiles. `photo-village.jpg` has an Adobe RGB profile, which the output doesn't carry yet (Task 8).
- The same 10,000 damaged files are made each run (seed 20270101). Every one differs from its original.

**Correction:** the first published version of this gate damaged its files badly: 2,868 of the 10,000 were unchanged and nearly all the rest were only changed at the first byte. An independent review caught it. The current numbers come from the fixed test.

## Not covered

- Linux: not run.
- Browsers: these runs use Node, which has the same engine as Chrome. Firefox and Safari are untested.
