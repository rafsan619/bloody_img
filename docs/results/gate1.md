# Gate 1 results

**PASS** on Windows (10.0.26300), AMD Ryzen 5 3500X 6-Core Processor, Node v24.17.0, 2026-12-31.

| Condition | Needed | Measured | |
|---|---|---|---|
| 0. Unit tests on this module | all pass | 63 passed, 0 failed | Pass |
| 1. Asks the browser for nothing | 0 imports | 0 | Pass |
| 2a. JPEG valid in two decoders, and as good as the usual library | SSIM within 0.0005, at most 1% bigger | 10 of 10, lowest SSIM 0.9473 | Pass |
| 2b. JPEG colour, average difference per channel | at most 5 of 255 | worst 3.38 | Pass |
| 2c. PNG exact in two decoders | 10 of 10 | 10 of 10 | Pass |
| 3. 12.2-megapixel JPEG, open and save | at most 3,000 ms | 344 ms (median of 433, 350, 340, 344, 341) | Pass |
| 4. Module after gzip | at most 300,000 bytes | 298,077 bytes | Pass |
| 5a. Memory after 1,000 calls | same as after 50 | 45,154,304 then 45,154,304 bytes | Pass |
| 5b. Damaged files | 10,000 with 0 crashes, none over 5 s | 10,000 tried, 0 crashes, slowest 439 ms | Pass |

Module: 673,793 bytes raw, 298,077 gzip, 248,643 Brotli. Of the damaged files, 8,340 kept their first bytes, so a decoder had to read them, and 1,166 still opened.

## Each picture

"Usual library" is libjpeg-turbo through sharp at the same settings.

| File | Before | After | Result | Usual library |
|---|---:|---:|---|---|
| photo-coin.jpg | 666,328 | 584,602 | SSIM 0.9789 | 594,017, SSIM 0.9789 |
| photo-flowers.jpg | 496,418 | 438,501 | SSIM 0.9854 | 457,147, SSIM 0.9854 |
| photo-goose.jpg | 448,874 | 396,991 | SSIM 0.9868 | 405,151, SSIM 0.9868 |
| photo-jellyfish.jpg | 274,506 | 240,593 | SSIM 0.9902 | 254,824, SSIM 0.9902 |
| photo-noodles.jpg | 354,998 | 315,889 | SSIM 0.9887 | 330,609, SSIM 0.9887 |
| photo-ship.jpg | 425,112 | 362,947 | SSIM 0.9826 | 367,989, SSIM 0.9826 |
| photo-squirrel.jpg | 471,723 | 415,887 | SSIM 0.9893 | 421,268, SSIM 0.9893 |
| photo-temple.jpg | 719,905 | 625,018 | SSIM 0.9822 | 632,122, SSIM 0.9822 |
| photo-tokyo.jpg | 2,892,656 | 1,968,685 | SSIM 0.9473 | 2,057,242, SSIM 0.9473 |
| photo-village.jpg | 954,260 | 840,194 | SSIM 0.9831 | 849,436, SSIM 0.9831 |
| screen-article.png | 125,918 | 116,178 | exact |  |
| screen-chart.png | 26,875 | 24,616 | exact |  |
| screen-code.png | 113,729 | 43,736 | exact |  |
| screen-dark.png | 202,900 | 166,112 | exact |  |
| screen-form.png | 20,173 | 18,416 | exact |  |
| screen-icons.png | 76,456 | 70,397 | exact |  |
| screen-map.png | 105,348 | 97,057 | exact |  |
| screen-photo-page.png | 670,106 | 651,548 | exact |  |
| screen-settings.png | 44,685 | 42,716 | exact |  |
| screen-table.png | 73,201 | 69,771 | exact |  |
