# Gate 1 results

**PASS** on Windows (10.0.26300), AMD Ryzen 5 3500X 6-Core Processor, Node v24.17.0, 2026-12-31.

| Condition | Needed | Measured | |
|---|---|---|---|
| 0. Unit tests on this module | all pass | 41 passed, 0 failed | Pass |
| 1. Asks the browser for nothing | 0 imports | 0 | Pass |
| 2a. JPEG valid in two decoders, and as good as the usual library | SSIM within 0.0005, at most 1% bigger | 10 of 10, lowest SSIM 0.9473 | Pass |
| 2b. JPEG colour, average difference per channel | at most 5 of 255 | worst 3.38 | Pass |
| 2c. PNG exact in two decoders | 10 of 10 | 10 of 10 | Pass |
| 3. 12.2-megapixel JPEG, open and save | at most 3,000 ms | 287 ms (median of 392, 288, 280, 285, 287) | Pass |
| 4. Module after gzip | at most 300,000 bytes | 292,479 bytes | Pass |
| 5a. Memory after 1,000 calls | same as after 50 | 35,323,904 then 35,323,904 bytes | Pass |
| 5b. Damaged files | 10,000 with 0 crashes, none over 5 s | 10,000 tried, 0 crashes, slowest 290 ms | Pass |

Module: 662,066 bytes raw, 292,479 gzip, 242,779 Brotli. Of the damaged files, 8,330 kept their first bytes, so a decoder had to read them, and 1,553 still opened.

## Each picture

"Usual library" is libjpeg-turbo through sharp at the same settings.

| File | Before | After | Result | Usual library |
|---|---:|---:|---|---|
| photo-coin.jpg | 666,328 | 594,035 | SSIM 0.9789 | 594,017, SSIM 0.9789 |
| photo-flowers.jpg | 496,418 | 457,165 | SSIM 0.9854 | 457,147, SSIM 0.9854 |
| photo-goose.jpg | 448,874 | 405,169 | SSIM 0.9868 | 405,151, SSIM 0.9868 |
| photo-jellyfish.jpg | 274,506 | 254,842 | SSIM 0.9902 | 254,824, SSIM 0.9902 |
| photo-noodles.jpg | 354,998 | 330,627 | SSIM 0.9887 | 330,609, SSIM 0.9887 |
| photo-ship.jpg | 425,112 | 368,007 | SSIM 0.9826 | 367,989, SSIM 0.9826 |
| photo-squirrel.jpg | 471,723 | 421,286 | SSIM 0.9893 | 421,268, SSIM 0.9893 |
| photo-temple.jpg | 719,905 | 632,140 | SSIM 0.9822 | 632,122, SSIM 0.9822 |
| photo-tokyo.jpg | 2,892,656 | 2,057,260 | SSIM 0.9473 | 2,057,242, SSIM 0.9473 |
| photo-village.jpg | 954,260 | 849,454 | SSIM 0.9831 | 849,436, SSIM 0.9831 |
| screen-article.png | 125,918 | 119,317 | exact |  |
| screen-chart.png | 26,875 | 26,321 | exact |  |
| screen-code.png | 113,729 | 112,074 | exact |  |
| screen-dark.png | 202,900 | 185,750 | exact |  |
| screen-form.png | 20,173 | 18,447 | exact |  |
| screen-icons.png | 76,456 | 71,673 | exact |  |
| screen-map.png | 105,348 | 103,132 | exact |  |
| screen-photo-page.png | 670,106 | 655,815 | exact |  |
| screen-settings.png | 44,685 | 43,557 | exact |  |
| screen-table.png | 73,201 | 71,455 | exact |  |
