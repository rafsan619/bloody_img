// Builds the test pictures. The results are committed, so this only runs to
// change them: node scripts/corpus.mjs [photos] [screens] [odd]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import sharp from 'sharp';

const dir = 'test/corpus';
const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ['photos', 'screens', 'odd']);
mkdirSync(dir, { recursive: true });
const save = (name, bytes) => { writeFileSync(`${dir}/${name}`, bytes); console.log(name, bytes.length); };

// All CC0 on Wikimedia Commons. The first is the original, at 12 megapixels;
// the rest are Commons' own 1920-pixel versions.
const PHOTOS = [
  ['tokyo', 'File:Tokyo Metropolitan Government Building 2022-03-02.jpg', true],
  ['noodles', 'File:Guilin mifan.jpg'],
  ['goose', 'File:Brent goose.jpg'],
  ['jellyfish', "File:Lion's mane jellyfish in Gullmarn fjord at Sämstad 8.jpg"],
  ['flowers', 'File:Cosmos bipinnatus in Jardin universitaire Roger-Van den Hende, Quebec city, Quebec, Canada.jpg'],
  ['ship', 'File:IONIS IMO 7350325 Piraeus Greece.jpg'],
  ['temple', 'File:Haeinsa Temple 04.jpg'],
  ['coin', 'File:Coin of Nader Shah, minted in Daghestan (Dagestan).jpg'],
  ['squirrel', 'File:Squirrel in Jardin botanique Roger-Van den Hende, Quebec city, Canada.jpg'],
  ['village', 'File:Domme mairie mai.jpg'],
];

if (want.has('photos')) {
  const headers = { 'User-Agent': 'bloodpix-corpus-script/1.0' };
  const rows = [];
  for (const [name, title, original] of PHOTOS) {
    const q = new URLSearchParams({ action: 'query', format: 'json', titles: title, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1920', iiextmetadatafilter: 'LicenseShortName|Artist' });
    const page = Object.values((await (await fetch(`https://commons.wikimedia.org/w/api.php?${q}`, { headers })).json()).query.pages)[0];
    const info = page.imageinfo[0];
    const licence = info.extmetadata.LicenseShortName.value;
    if (licence !== 'CC0') throw new Error(`${title} is ${licence}, not CC0`);
    const res = await fetch(original ? info.url : info.thumburl, { headers });
    if (!res.ok) throw new Error(`${title}: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const { width, height, format } = await sharp(bytes).metadata();
    if (format !== 'jpeg') throw new Error(`${title} came back as ${format}`);
    save(`photo-${name}.jpg`, bytes);
    const author = info.extmetadata.Artist.value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    rows.push(`| photo-${name}.jpg | [${title.slice(5)}](${info.descriptionurl}) | ${author} | ${width} x ${height} | \`${createHash('sha256').update(bytes).digest('hex')}\` |`);
  }
  writeFileSync(`${dir}/SOURCES.md`, `# Test pictures

Photos are CC0 from Wikimedia Commons. Screenshots (\`screen-*\`) are made by \`scripts/corpus.mjs\` from the pages in this folder, one of which shows photo-temple.jpg. Special cases (\`odd-*\`) are made from photo-goose.jpg, except the animated one, which is plain colours. The name and place in odd-gps.jpg are made up. The \`unseen-*\` pictures come from pages written for an independent review; some show the CC0 photos below. They check whether results carry over, so don't tune on them. Three of them (inbox, shadows, pixel-art) did show faults that were then fixed.

| File | Source | Author | Size | SHA-256 |
|---|---|---|---|---|
${rows.join('\n')}
`);
}

if (want.has('screens')) {
  const { chromium } = await import('@playwright/test');
  // Uses the Chrome already on this computer, so nothing extra is downloaded.
  const browser = await chromium.launch({ channel: process.env.SCREENS_CHANNEL ?? 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const f of readdirSync(`${dir}/pages`).filter((f) => f.endsWith('.html')).sort()) {
    await page.goto(pathToFileURL(resolve(`${dir}/pages/${f}`)).href);
    await page.evaluate(() => document.fonts.ready);
    save(`screen-${f.replace('.html', '')}.png`, await page.screenshot());
  }
  await browser.close();
}

if (want.has('odd')) {
  if (!existsSync(`${dir}/photo-goose.jpg`)) throw new Error('Run with "photos" first.');
  const small = await sharp(readFileSync(`${dir}/photo-goose.jpg`)).resize(320).png().toBuffer();
  const s = () => sharp(small);
  save('odd-grey.jpg', await s().greyscale().jpeg({ quality: 90 }).toBuffer());
  save('odd-cmyk.jpg', await s().toColourspace('cmyk').withIccProfile('cmyk').jpeg({ quality: 90 }).toBuffer());
  save('odd-progressive.jpg', await s().jpeg({ quality: 90, progressive: true }).toBuffer());
  save('odd-p3.jpg', await s().withIccProfile('p3').jpeg({ quality: 90 }).toBuffer());
  save('odd-gps.jpg', await s().withExif({ IFD0: { Artist: 'Test Person', Copyright: 'Secret' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 3230/100', GPSLongitudeRef: 'W', GPSLongitude: '0/1 7/1 4366/100' } }).jpeg({ quality: 90 }).toBuffer());
  const { data, info } = await s().resize(120, 80, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  for (let o = 1; o <= 8; o++) {
    save(`odd-turned-${o}.jpg`, await sharp(data, { raw: info }).withMetadata({ orientation: o }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer());
  }
  save('odd-16bit.png', await s().toColourspace('rgb16').png().toBuffer());
  save('odd-interlaced.png', await s().png({ progressive: true }).toBuffer());
  save('odd-palette.png', await s().png({ palette: true, colours: 16 }).toBuffer());
  save('odd-1x1.png', await s().resize(1, 1).png().toBuffer());
  save('odd-1x20000.png', await s().resize(1, 20_000, { fit: 'fill' }).png().toBuffer());
  save('odd-lossy.webp', await s().webp({ quality: 80 }).toBuffer());
  save('odd-lossless.webp', await s().webp({ lossless: true }).toBuffer());
  const frames = await Promise.all(['red', 'green', 'blue'].map((background) => sharp({ create: { width: 40, height: 30, channels: 4, background } }).png().toBuffer()));
  save('odd-animated.webp', await sharp(frames, { join: { animated: true } }).webp({ loop: 0, delay: [100, 100, 100] }).toBuffer());
  save('odd-png-named.jpg', await s().png().toBuffer());
}
