# Photos: two details behind the claims

## Colour against MozJPEG

Three photos at 1,280 pixels, each compared with its source. Ours at quality 80, MozJPEG at 86, where the sizes are closest. PSNR in dB, for brightness and the two colour channels. Higher is better.

| Photo | | Bytes | SSIM | Brightness | Blue | Red |
|---|---|---:|---:|---:|---:|---:|
| goose | Ours | 164,294 | 0.9652 | 37.5 | 47.1 | 47.4 |
| | MozJPEG | 166,113 | 0.9678 | 37.5 | 49.2 | 49.4 |
| squirrel | Ours | 186,290 | 0.9742 | 37.6 | 42.3 | 45.0 |
| | MozJPEG | 187,921 | 0.9735 | 37.2 | 44.6 | 47.2 |
| ship | Ours | 145,378 | 0.9605 | 36.1 | 40.4 | 38.8 |
| | MozJPEG | 151,673 | 0.9626 | 35.9 | 42.3 | 40.2 |

So MozJPEG keeps colour 1.4 to 2.3 dB better at about the same size.

## What fitting the code tables saves

The ten test photos at full size and quality 80, before and after [jpeg_opt.blood](../../core/src/jpeg_opt.blood). Between 1.1% and 5.6% smaller, and every pixel the same in two decoders. `test/core/jpeg_opt.test.ts` checks the pixels and that it helps.
