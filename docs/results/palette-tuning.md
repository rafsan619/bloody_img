# Tuning the colour reduction

Measured on 1 January 2027 on Windows, Ryzen 5 3500X, Node 24, with `core/examples/palette_try` built for wasm at `--opt z`. "sharp" is sharp 0.35.6 in palette mode at effort 10.

## Compared with sharp, fairly

By default sharp dithers fully and packs at level 6. Both make its files bigger, and dithering lowers SSIM. So here sharp runs without dithering and at level 9, and its quality is lowered for each picture until its SSIM is no higher than ours. Quality is the setting on our side.

| Pictures | Quality | Ours | sharp | Size | SSIM ours | sharp | Colour error ours | sharp |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Ten test screenshots | 60 | 362,109 | 379,675 | -4.6% | 0.99844 | 0.99838 | 0.121 | 0.132 |
| Ten test screenshots | 80 | 418,108 | 443,911 | -5.8% | 0.99906 | 0.99898 | 0.086 | 0.097 |
| Ten test screenshots | 95 | 428,625 | 455,346 | -5.9% | 0.99927 | 0.99924 | 0.073 | 0.076 |
| 16 new pictures | 60 | 2,465,371 | 1,495,373 | +64.9% | 0.99738 | 0.99453 | 0.134 | 0.230 |
| 16 new pictures | 80 | 2,486,515 | 1,526,768 | +62.9% | 0.99821 | 0.99542 | 0.100 | 0.190 |
| 16 new pictures | 95 | 2,511,109 | 1,546,949 | +62.3% | 0.99867 | 0.99587 | 0.078 | 0.175 |
| New, without `photo-text` | 60 | 1,069,437 | 1,120,583 | -4.6% | 0.99721 | 0.99665 | 0.142 | 0.172 |
| New, without `photo-text` | 80 | 1,090,581 | 1,151,978 | -5.3% | 0.99809 | 0.99760 | 0.107 | 0.129 |
| New, without `photo-text` | 95 | 1,115,175 | 1,172,159 | -4.9% | 0.99858 | 0.99808 | 0.084 | 0.113 |

- **On ordinary screenshots we are about 4 to 6% smaller at equal SSIM.** That is the honest size of the advantage.
- **Photos on a page can go the other way.** `photo-text` is a page filled by a photo. 256 colours can't bring it to our error limit, so we save it losslessly at 1,396 KB. sharp always reduces, and gives 375 KB at a lower SSIM of 0.963.
- **The advantage is mostly packing, not colours.** With sharp's colours packed by our own PNG writer, at an SSIM no lower than ours, we were 0.5% smaller on 9 of the ten screenshots and 6% bigger on 13 of the new pictures. sharp couldn't reach our SSIM on the others, or we refused them.
- SSIM sees brightness only. Colour error is the average OKLab distance times 100.
- When we save losslessly, no sharp setting can match our SSIM, so its best quality is used.

### Each picture at quality 80

Bold marks the pictures where sharp is smaller. The last two columns are sharp with its defaults at quality 80.

| Picture | How, colours | Ours | sharp, fair | Size | SSIM ours | sharp, fair | sharp, defaults | SSIM |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| screen-article | reduced, 66 | 43,037 | 45,462 | -5.3% | 0.99989 | 0.99988 | 52,027 | 0.99996 |
| screen-chart | reduced, 39 | 17,663 | 18,505 | -4.6% | 0.99997 | 0.99994 | 21,498 | 0.99984 |
| screen-code | reduced, 53 | 37,328 | 38,665 | -3.5% | 0.99951 | 0.99934 | 43,665 | 0.99989 |
| screen-dark | reduced, 176 | 20,356 | 20,467 | -0.5% | 0.99596 | 0.99582 | 63,651 | 0.98733 |
| screen-form | reduced, 55 | 9,612 | 8,813 | **+9.1%** | 0.99996 | 0.99995 | 10,155 | 0.99996 |
| screen-icons | reduced, 103 | 29,284 | 28,975 | **+1.1%** | 0.99976 | 0.99973 | 31,034 | 0.99978 |
| screen-map | reduced, 45 | 26,000 | 27,407 | -5.1% | 0.99796 | 0.99766 | 32,258 | 0.99889 |
| screen-photo-page | reduced, 256 | 190,762 | 210,202 | -9.2% | 0.99780 | 0.99775 | 213,575 | 0.99761 |
| screen-settings | reduced, 47 | 16,804 | 17,403 | -3.4% | 0.99994 | 0.99992 | 20,205 | 0.99996 |
| screen-table | reduced, 72 | 27,262 | 28,012 | -2.7% | 0.99981 | 0.99981 | 29,531 | 0.99983 |

The new pictures were made by the reviewer. The limits were not tuned on them, except that the three `inbox` pages were used to set how small a detail keeps its colour.

| Picture | How, colours | Ours | sharp, fair | Size | SSIM ours | sharp, fair | sharp, defaults | SSIM |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| inbox | reduced, 70 | 29,027 | 30,493 | -4.8% | 0.99998 | 0.99997 | 32,770 | 0.99993 |
| inbox-2x | reduced, 86 | 83,000 | 87,939 | -5.6% | 0.99994 | 0.99994 | 97,934 | 0.99995 |
| inbox-3x | reduced, 86 | 145,341 | 147,712 | -1.6% | 0.99995 | 0.99994 | 162,297 | 0.99995 |
| text-colour | reduced, 154 | 72,743 | 78,185 | -7.0% | 0.99989 | 0.99988 | 80,347 | 0.99971 |
| terminal | reduced, 91 | 52,407 | 56,907 | -7.9% | 0.99978 | 0.99972 | 59,424 | 0.99993 |
| hero | reduced, 64 | 21,605 | 18,808 | **+14.9%** | 0.99281 | 0.99252 | 62,007 | 0.97697 |
| shadows | reduced, 58 | 35,837 | 35,880 | -0.1% | 0.99724 | 0.99707 | 53,289 | 0.99473 |
| dark-chart | reduced, 49 | 18,279 | 19,508 | -6.3% | 0.99993 | 0.99992 | 21,484 | 0.99995 |
| photo-text | lossless | 1,395,934 | 374,790 | **+272.5%** | 1.00000 | 0.96270 | 454,513 | 0.94633 |
| photo-cards | reduced, 256 | 268,388 | 283,087 | -5.2% | 0.99254 | 0.99249 | 299,648 | 0.99136 |
| calendar | reduced, 119 | 26,235 | 26,212 | **+0.1%** | 0.99996 | 0.99996 | 36,524 | 0.99939 |
| long-page | exact | 315,150 | 342,234 | -7.9% | 1.00000 | 1.00000 | 340,252 | 0.99997 |
| alpha-logo | reduced, 68 | 8,696 | 8,344 | **+4.2%** | 0.99678 | 0.99587 | 12,291 | 0.99117 |
| alpha-shadow | reduced, 31 | 7,926 | 8,835 | -10.3% | 0.99273 | 0.99256 | 11,196 | 0.98453 |
| gradients | lossless | 2,662 | 4,488 | -40.7% | 1.00000 | 0.99433 | 62,108 | 0.93368 |
| pixel-art | reduced, 148 | 3,285 | 3,346 | -1.8% | 0.99980 | 0.99980 | 26,999 | 0.96395 |

**Where sharp wins:** `hero` by 15% (a wide gradient: we dither it lightly and sharp doesn't here, and without dithering ours is 18.8 KB too), `photo-text` by far, and `screen-form`, `alpha-logo`, `screen-icons` and `calendar` by 9% or less. At quality 95 it also wins on `shadows`, by 10%.

## Compared with sharp's defaults

This was the original comparison: sharp with full dithering and compressionLevel 6, at the same quality number as ours. It flatters us.

| Pictures | Quality | Ours | sharp | Size | SSIM ours | sharp | Colour error ours | sharp |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Ten test screenshots | 60 | 362,109 | 500,853 | -27.7% | 0.99844 | 0.99630 | 0.121 | 0.122 |
| Ten test screenshots | 80 | 418,108 | 517,599 | -19.2% | 0.99906 | 0.99830 | 0.086 | 0.085 |
| Ten test screenshots | 95 | 428,625 | 520,948 | -17.7% | 0.99927 | 0.99925 | 0.073 | 0.056 |
| 16 new pictures | 60 | 2,465,371 | 1,834,156 | +34.4% | 0.99738 | 0.97940 | 0.134 | 0.360 |
| 16 new pictures | 80 | 2,486,515 | 1,813,083 | +37.1% | 0.99821 | 0.98634 | 0.100 | 0.280 |
| 16 new pictures | 95 | 2,511,109 | 1,800,923 | +39.4% | 0.99867 | 0.99389 | 0.078 | 0.181 |
| New, without `photo-text` | 60 | 1,069,437 | 1,379,643 | -22.5% | 0.99721 | 0.98160 | 0.142 | 0.306 |
| New, without `photo-text` | 80 | 1,090,581 | 1,358,570 | -19.7% | 0.99809 | 0.98901 | 0.107 | 0.220 |
| New, without `photo-text` | 95 | 1,115,175 | 1,346,410 | -17.2% | 0.99858 | 0.99706 | 0.084 | 0.115 |

## What was decided

| Setting | First plan | Now |
|---|---|---|
| Error limit at quality 80 | 10,310 | **4,500**, and the rest of the table by the same ratio |
| Even areas | counted like any pixel | **4 times for each of the four neighbours with the same colour** |
| Small details | nothing special | **keep their colour** while there is room in the palette |
| When 256 colours miss the limit | save losslessly | **use all 256 if the error is at most 10,310** |
| Dithering when the picture isn't flat | 10 | **4** |

### Limit and dithering

The ten screenshots against sharp's defaults at quality 80: size, then SSIM, then shifted colours. A shifted colour is an even area of at least 0.05% of the picture that moved by more than 3 of 255 per channel.

| Limit | No dithering | 8 | 10 | 16 |
|---|---|---|---|---|
| 13,000 | -36.5%, -0.00057, 5 | -30.2%, -0.00183, 5 | -28.2%, -0.00223, 5 | -21.5%, -0.00433, 6 |
| 10,310 | -32.6%, -0.00025, 4 | -26.3%, -0.00128, 4 | -24.4%, -0.00160, 4 | -18.1%, -0.00347, 5 |
| 8,000 | -28.4%, +0.00024, 0 | -22.2%, -0.00048, 0 | -20.1%, -0.00071, 0 | -13.7%, -0.00229, 1 |
| **4,500** | **-19.2%, +0.00075, 0** | not measured | -11.3%, +0.00025, 0 | -5.3%, -0.00054, 0 |

- **4,500 was chosen before details kept their colour.** A looser limit would now also match sharp's defaults on SSIM. It was left alone because a wrong colour is worse than a slightly bigger file.
- **Dithering** makes these pictures bigger and lowers SSIM. All ten count as flat, so it is off for them by default.
- **Strength 4 for the rest:** on test gradients, 4 added about 9% to the file and 10 doubled it. By eye, 10 hides bands a little better, and 4 hardly differs from none. Bands are faint at all three.

### Small details

On an inbox page, a 6-pixel red badge, red "Overdue" text and a 1-pixel orange line turned brown, because they are too small to matter to an average. Now the colours of small details are added after the palette is chosen. On the three inbox pages, at 1x, 2x and 3x, the largest colour error for the badges, lines, tick, logo and coloured text fell from 13.2 to 2.7 (OKLab times 100). On text pages 1,280, 2,560 and 3,840 wide, every red or green shape from 2 by 2 pixels up kept its colour. Together with the other changes in this round, the inbox pages became 6 to 15% bigger.

A detail gets no help when all 256 colours are already used.

### No jump in size

`screen-photo-page.png` can't reach the limit above quality 80. It used to go from 187 KB to 652 KB between two qualities. It is now 191 KB from quality 80 to 99, and 168 to 189 KB from 70 to 79.

A jump remains for pictures whose error with 256 colours is just over 10,310. They are saved losslessly.

## Speed

Other builds were running at the same time.

| Picture | Choose colours | Whole job |
|---|---:|---:|
| Ordinary 1280 by 800 screenshot | 10 to 95 ms | 60 to 140 ms |
| `screen-photo-page.png` | 0.2 s | 0.3 to 0.7 s, depending on quality |
| 12-megapixel photo, 256 colours, dithered | | 3.7 s |
| 12-megapixel photo, refused | | 0.6 s |
| 12-megapixel photo, lossless | | 0.9 s |
| Pictures made to be slow, 193,000 colours | | 0.05 s |

The whole job doesn't include opening the picture. Memory for 48 megapixels of noise, saved losslessly, peaks at 770 MB, down from 1,346 MB.
