# Gate 2 results

**PASS** on Windows, AMD Ryzen 5 3500X 6-Core Processor, Node v24.17.0. Quality 80 throughout. Written by `npm run gate2`.

| Condition | Needed | Measured | |
|---|---|---|---|
| Ten screenshots, total size | at most 1.05 times sharp's | 424,516 against 517,599 (-18.0%) | Pass |
| Ten screenshots, average SSIM | no lower than sharp's | 0.99911 against 0.99830 | Pass |

**These conditions flatter us.** They use the plan's settings for sharp: dithering on, and not its strongest packing. The fair comparison below is the one to quote.

## Fair comparison with sharp

sharp with its strongest packing and no dithering, at the lowest quality that looks at least as good as ours (SSIM at full size), or at its best when it can't reach ours.

| Pictures | Ours against sharp |
|---|---:|
| The ten screenshots, which we tuned on | -6.2% |
| 19 pictures made for an independent review | -4.1% |

The second set was not used for tuning, though three of its pictures (inbox, shadows, pixel-art) showed faults that were then fixed.

Left out: `unseen-photo-text.png`. Too photo-like for 256 colours, so we keep the exact PNG (1,395,934 bytes) and suggest JPEG. sharp makes 454,513 bytes, with visible loss.

## Module size

673,793 bytes raw, **298,077 after gzip**, 248,643 after Brotli. The matching jSquash and Squoosh modules total 434,460 after gzip and 358,718 after Brotli, and do somewhat more: stronger JPEG and lossy WebP. The final limit, decided after this gate, is 300,000 after gzip.

## Photos: JPEG against MozJPEG

Both save the same picture, 1,280 pixels on its longest side, and MozJPEG's quality is lowered until its SSIM is no lower than ours. In total ours are +0.1%. SSIM sees only brightness, though: in [three photos checked separately](photo-details.md), MozJPEG kept colour 1.4 to 2.3 dB better at about the same size. So ours are close, not equal.

| File | Ours | MozJPEG | Ours against it |
|---|---:|---:|---:|
| photo-coin.jpg | 234,937, 0.9554 | 231,384, 0.9569 | +1.5% |
| photo-flowers.jpg | 170,808, 0.9648 | 167,197, 0.9648 | +2.2% |
| photo-goose.jpg | 164,294, 0.9652 | 156,730, 0.9657 | +4.8% |
| photo-jellyfish.jpg | 96,254, 0.9730 | 97,709, 0.9741 | -1.5% |
| photo-noodles.jpg | 127,597, 0.9702 | 129,859, 0.9706 | -1.7% |
| photo-ship.jpg | 145,378, 0.9605 | 151,673, 0.9626 | -4.2% |
| photo-squirrel.jpg | 186,290, 0.9742 | 195,770, 0.9755 | -4.8% |
| photo-temple.jpg | 247,003, 0.9529 | 249,596, 0.9529 | -1.0% |
| photo-tokyo.jpg | 236,562, 0.9721 | 225,698, 0.9731 | +4.8% |
| photo-village.jpg | 339,291, 0.9587 | 340,632, 0.9598 | -0.4% |

## Speed

PNG: 206 ms per megapixel on the ten screenshots, start to finish, with 4 running at once.

## Every PNG

Bytes, then SSIM.

| File | Original | Ours | sharp, plan's settings | sharp, fair | Ours against fair |
|---|---:|---:|---:|---:|---:|
| screen-article.png | 125,918 | 43,037, 0.9999 | 52,027, 1.0000 | 46,111, 0.9999 | -6.7% |
| screen-chart.png | 26,875 | 17,663, 1.0000 | 21,498, 0.9998 | 18,847, 1.0000 | -6.3% |
| screen-code.png | 113,729 | 43,736, 1.0000 | 43,665, 0.9999 | 45,463, 1.0000 | -3.8% |
| screen-dark.png | 202,900 | 20,356, 0.9960 | 63,651, 0.9873 | 21,256, 0.9960 | -4.2% |
| screen-form.png | 20,173 | 9,612, 1.0000 | 10,155, 1.0000 | 8,821, 1.0000 | +9.0% |
| screen-icons.png | 76,456 | 29,284, 0.9998 | 31,034, 0.9998 | 29,156, 0.9998 | +0.4% |
| screen-map.png | 105,348 | 26,000, 0.9980 | 32,258, 0.9989 | 27,306, 0.9982 | -4.8% |
| screen-photo-page.png | 670,106 | 190,762, 0.9978 | 213,575, 0.9976 | 210,202, 0.9977 | -9.2% |
| screen-settings.png | 44,685 | 16,804, 0.9999 | 20,205, 1.0000 | 17,411, 0.9999 | -3.5% |
| screen-table.png | 73,201 | 27,262, 0.9998 | 29,531, 0.9998 | 28,009, 0.9998 | -2.7% |

| File | Original | Ours | sharp, plan's settings | sharp, fair | Ours against fair |
|---|---:|---:|---:|---:|---:|
| unseen-alpha-logo.png | 46,239 | 8,696, 0.9968 | 12,291, 0.9912 | 9,009, 0.9968 | -3.5% |
| unseen-alpha-shadow.png | 30,340 | 7,926, 0.9927 | 11,196, 0.9845 | 9,071, 0.9943 | -12.6% |
| unseen-calendar.png | 49,997 | 26,235, 1.0000 | 36,524, 0.9994 | 26,441, 1.0000 | -0.8% |
| unseen-dark-chart.png | 47,662 | 18,657, 1.0000 | 21,484, 1.0000 | 20,333, 1.0000 | -8.2% |
| unseen-dash.png | 45,011 | 12,387, 0.9939 | 25,049, 0.9767 | 13,874, 0.9939 | -10.7% |
| unseen-docs.png | 65,737 | 33,112, 1.0000 | 34,276, 0.9999 | 34,845, 1.0000 | -5.0% |
| unseen-gradients.png | 38,934 | 2,662, 1.0000 | 62,108, 0.9337 | 4,488, 0.9943 | -40.7% |
| unseen-heat.png | 152,614 | 60,001, 0.9996 | 86,063, 0.9947 | 59,385, 0.9995 | +1.0% |
| unseen-hero.png | 269,497 | 21,605, 0.9928 | 62,007, 0.9770 | 19,265, 0.9928 | +12.1% |
| unseen-illus.png | 88,592 | 39,677, 0.9985 | 54,900, 0.9896 | 41,360, 0.9986 | -4.1% |
| unseen-inbox.png | 64,960 | 30,164, 1.0000 | 32,770, 0.9999 | 31,447, 1.0000 | -4.1% |
| unseen-long-page.png | 715,348 | 346,491, 1.0000 | 340,252, 1.0000 | 342,234, 1.0000 | +1.2% |
| unseen-photo-badge.png | 684,345 | 193,618, 0.9969 | 217,744, 0.9968 | 210,388, 0.9969 | -8.0% |
| unseen-photo-cards.png | 1,016,955 | 268,388, 0.9925 | 299,648, 0.9914 | 283,087, 0.9925 | -5.2% |
| unseen-photo-text.png | 1,483,779 | 1,395,934, 1.0000 | 454,513, 0.9463 |  | kept exact: looks like a photo |
| unseen-pixel-art.png | 13,013 | 3,423, 1.0000 | 26,999, 0.9639 | 3,503, 1.0000 | -2.3% |
| unseen-shadows.png | 79,797 | 51,346, 1.0000 | 53,289, 0.9947 | 55,580, 1.0000 | -7.6% |
| unseen-slide.png | 773,132 | 237,813, 0.9912 | 268,545, 0.9890 | 251,783, 0.9908 | -5.5% |
| unseen-terminal.png | 157,246 | 52,407, 0.9998 | 59,424, 0.9999 | 56,281, 0.9998 | -6.9% |
| unseen-text-colour.png | 201,719 | 72,743, 0.9999 | 80,347, 0.9997 | 78,339, 0.9999 | -7.1% |
