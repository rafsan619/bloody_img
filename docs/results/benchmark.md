# Benchmark

The numbers behind the README. Measured at quality 80 on Windows 11, Ryzen 5 3500X, Node 24, with `npm run gate1` and `npm run gate2`. Sizes are in bytes.

## Module size

| | gzip | Brotli |
|---|---:|---:|
| Bloodpix | 298,348 | 248,963 |
| jSquash and Squoosh modules for the same jobs | 434,460 | 358,718 |

The second row is six modules: `mozjpeg_enc` and `mozjpeg_dec` from @jsquash/jpeg 1.6.1, @jsquash/png 3.1.2, @jsquash/oxipng 2.3.0, `webp_enc` from @jsquash/webp 1.6.0, and Squoosh's `imagequant` (commit e8d35e0). It leaves out opening WebP, which Bloodpix includes. On the other hand, those modules save stronger JPEG and lossy WebP, which Bloodpix can't. So this is not a like-for-like comparison, and it says nothing about Blood against C, C++ or Rust in general.

The whole site, with fonts, is about 440 KB to download.

## PNG against sharp

Fair comparison: sharp 0.35.6 with its strongest packing and no dithering, at the lowest quality that looks at least as good as ours by full-size SSIM.

| Pictures | Bloodpix against sharp |
|---|---:|
| Ten screenshots, which were used for tuning | 6.2% smaller |
| 19 pictures made for an independent review | 4.1% smaller |

**Losses.** sharp is smaller on `hero` (12%), `screen-form` (9%), `long-page` (1%), `heat` (1%) and `screen-icons` (0.4%). `photo-text`, a page that is mostly a photo, stays an exact PNG of 1,395,934 bytes, where sharp makes 454,513 with visible loss.

With the settings first planned for this comparison, ours came out 18% smaller. That number should not be quoted: sharp had dithering on and did not use its strongest packing.

## Photos against MozJPEG

Ten photos, 1,280 pixels on the longest side, MozJPEG's quality lowered until its SSIM is no lower than ours: ours are 0.1% larger in total, from 4.8% smaller to 4.8% larger. SSIM sees only brightness. In [three photos checked separately](photo-details.md), MozJPEG kept colour 1.4 to 2.3 dB better at about the same size.

Bloodpix's own JPEG step matches libjpeg-turbo's pixels exactly and makes the files [1.1 to 5.6%](photo-details.md) smaller by fitting the code tables to each picture.

## Speed

| Job | Time |
|---|---:|
| Open and save a 12-megapixel JPEG | about 0.3 s |
| Shrink a screenshot, per megapixel | about 0.2 s |

Both in Node, with nothing else running for the first and four at once for the second. Rivals were not timed.

## Not measured

Phones, battery use, and memory in real browsers.
