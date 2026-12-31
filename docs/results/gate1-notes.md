# Notes on Gate 1

The numbers are in [gate1.md](gate1.md), written by `npm run gate1`. Two of the seven rows fail. The limits were not changed.

## JPEG quality: one photo of ten misses

`photo-tokyo.jpg` scores 0.9473, and 0.95 is needed. libjpeg-turbo, the usual JPEG library, gives the same score at the same settings on all ten photos, and its files are 18 bytes smaller each time. So this is what JPEG at quality 80 does to that photo, not a fault in Blood. A fairer condition would be "no worse than the usual library", but that is a change to agree on, not one to slip in.

## Module size: 42 KB over

| Version | After gzip | After Brotli |
|---|---:|---:|
| First build | 340,366 | 275,334 |
| Without readers for formats we refuse | 304,653 | 248,471 |
| Also shrunk with wasm-opt (current) | 292,241 | 242,866 |
| Current, with only the simple resize code | 254,821 | 214,142 |
| Current, without opening lossy WebP | 261,146 | 218,472 |

The last two were measured in a separate copy and are not in the project. The simple resize code keeps every feature but is slower; how much was not measured. Together they should land near 224,000 after gzip, which is an estimate.

The plan's Gate 2 limit is 180,000 after Brotli, and colour reduction and the JPEG optimiser still have to be added. That limit looks out of reach without larger cuts.

For scale, the matching jSquash and Squoosh modules total 434,460 bytes after gzip and 358,718 after Brotli. They also do more than this module does today.

## How it was measured

- SSIM compares full-size pictures. The library's default shrinks them first, and it gave a photo saved at quality 15 a score of 0.975.
- Colours are compared as stored, ignoring colour profiles. `photo-village.jpg` has an Adobe RGB profile, which the output doesn't carry yet (Task 8).
- The same 10,000 damaged files are made each run (seed 20270101).

## Not covered

- Linux: not run.
- Browsers: these runs use Node, which has the same engine as Chrome. Firefox and Safari are untested.
