# Tuning the colour reduction

Measured on 1 January 2027 on Windows, Ryzen 5 3500X, Node 24, with `core/examples/palette_try` built for wasm at `--opt z`. The pictures are the ten `screen-*.png` in `test/corpus`, each 1280 by 800.

**Compared with** sharp 0.35.6, `png({ palette: true, quality: 80, effort: 10 })`: 517,599 bytes in total, average SSIM 0.998305. SSIM is `ssim.js` at full size. It sees brightness only, so colour has its own column.

**Shifted colours** counts even areas that visibly changed colour: any colour that covers at least 0.05% of a picture in runs of 4 or more pixels, and moved by more than 3 of 255 per channel. sharp has none.

## What was decided

| Setting | Before | Now |
|---|---|---|
| Error limit at quality 80 | 10,310 | **4,500**, and the rest of the table by the same ratio |
| Even areas | counted like any pixel | **count up to 16 times** |
| Dithering | 10, or 0 for flat pictures | unchanged |

At quality 80 the ten pictures now total **387,209 bytes, 25.2% less than sharp, at an average SSIM of 0.99837**, which is 0.00007 higher.

## Limit and dithering

Size against sharp, then SSIM against sharp, then shifted colours.

| Limit | No dithering | 8 | 10 | 16 |
|---|---|---|---|---|
| 13,000 | -43.6%, -0.00138, 7 | -36.6%, -0.00354, 8 | -34.6%, -0.00424, 8 | -27.4%, -0.00783, 13 |
| 10,310 | -39.5%, -0.00094, 5 | -33.0%, -0.00256, 5 | -31.1%, -0.00309, 5 | -24.1%, -0.00571, 7 |
| 8,000 | -34.8%, -0.00060, 3 | -28.8%, -0.00177, 3 | -26.8%, -0.00215, 3 | -20.3%, -0.00426, 5 |
| **4,500** | **-25.2%, +0.00007, 1** | -19.5%, -0.00059, 1 | -17.2%, -0.00082, 1 | -11.1%, -0.00215, 2 |

- **Why 4,500:** the three limits first planned all score below sharp. About 5,000 is the highest that doesn't, and 4,500 leaves a little room.
- **Why not lower:** below about 4,260, `screen-photo-page.png` can't be done with 256 colours. It is then saved without loss at about 650 KB instead of 187 KB.
- **Dithering** makes these pictures both bigger and worse. All ten count as flat, so the default already leaves it off. The default of 10 for other pictures was not tested here.

## Even areas

A plain average over a mostly white page hides small coloured areas. At a limit of 10,310 the pink and blue blocks on the map became one grey, and SSIM didn't notice. Counting a run of equal pixels as many times as it is long, up to 16, fixes most of that for little size:

| Counts up to | Limit 10,310 | Limit 5,000 |
|---|---|---|
| 1 | -41.6%, -0.00183, 62 | not measured |
| 4 | -40.1%, -0.00104, 22 | -26.6%, +0.00014, 6 |
| 8 | -40.0%, -0.00105, 11 | -27.3%, -0.00006, 1 |
| **16** | -39.5%, -0.00094, 5 | -27.0%, +0.00000, 1 |
| 64 | -38.9%, -0.00100, 3 | -26.5%, +0.00002, 1 |

## Each picture at quality 80

| Picture | sharp | Ours | Size | SSIM sharp | SSIM ours | Colours |
|---|---:|---:|---:|---:|---:|---:|
| screen-article.png | 52,027 | 38,379 | -26.2% | 0.99996 | 0.99977 | 27 |
| screen-chart.png | 21,498 | 14,501 | -32.5% | 0.99984 | 0.99959 | 13 |
| screen-code.png | 43,665 | 35,071 | -19.7% | 0.99989 | 0.99903 | 34 |
| screen-dark.png | 63,651 | 18,066 | -71.6% | 0.98733 | 0.99512 | 134 |
| screen-form.png | 10,155 | 6,683 | -34.2% | 0.99996 | 0.99977 | 13 |
| screen-icons.png | 31,034 | 27,958 | -9.9% | 0.99978 | 0.99948 | 76 |
| screen-map.png | 32,258 | 20,684 | -35.9% | 0.99889 | 0.99398 | 15 |
| screen-photo-page.png | 213,575 | 187,206 | -12.3% | 0.99761 | 0.99766 | 236 |
| screen-settings.png | 20,205 | 13,260 | -34.4% | 0.99996 | 0.99964 | 16 |
| screen-table.png | 29,531 | 25,401 | -14.0% | 0.99983 | 0.99971 | 27 |

**Read the average with care.** It is level with sharp because `screen-dark.png` gains 0.0078, most likely because sharp dithers its gradients and we don't. Eight of the ten score slightly below sharp, mostly by less than 0.001. The map is the weakest, at 0.0049 below, because we keep 15 colours and sharp keeps 29, so the soft edges of its pale roads are coarser. A limit of 2,000 brings every picture that still fits to within 0.0003 of sharp, but `screen-photo-page.png` no longer fits.

One even area still shifts: a colour in `screen-code.png`, by 4.1 of 255.

## Other qualities

| Quality | Size | SSIM | Shifted colours |
|---:|---:|---:|---:|
| 0 | -64.7% | -0.00772 | 52 |
| 20 | -52.8% | -0.00331 | 28 |
| 40 | -46.3% | -0.00186 | 13 |
| 60 | -36.0% | -0.00071 | 3 |
| 70 | -31.7% | -0.00029 | 1 |
| 80 | -25.2% | +0.00007 | 1 |
| 90 | -17.6% | +0.00044 | 0 |

All against sharp at quality 80. At 90 the photo page doesn't fit in 256 colours, so its row counts it as equal to sharp. The real total there is higher.

## Speed

Other builds were running at the same time, so these are on the high side.

| Picture | Choose colours | Whole job |
|---|---:|---:|
| Ordinary 1280 by 800 screenshot | 7 to 30 ms | 50 to 90 ms |
| `screen-photo-page.png` | 0.3 to 0.4 s | 0.4 to 0.5 s |
| 12-megapixel photo, 229 colours, dithered | 0.5 s | 2.9 s |
| 48 megapixels of white | | 3.2 s |

The whole job doesn't include opening the picture.
