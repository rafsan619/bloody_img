// The letters that only some file names need, such as Ł or Ω.
//
// As ordinary web fonts, browsers fetch these when a name first needs one, which
// would be after pictures have arrived. Safari may even fetch them a second time.
// So they are fetched once, at the start, and kept in memory: then there is
// nothing left to ask the network for.
import latinExt from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2?url';
import extra from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-extra-wght-normal.woff2?url';

const RARE: [url: string, letters: string][] = [
  [latinExt, 'U+20, U+A0, U+100-107, U+10A-113, U+116-11B, U+11E-123, U+126-127, U+12A-12B, U+12E-130, U+132-133, U+136-137, U+139-13E, U+141-148, U+150-151, U+154-155, U+158-15B, U+15E-165, U+16A-16B, U+16E-17E, U+192, U+218-21B, U+237, U+2C7, U+2C9, U+2DD, U+300-304, U+306-308, U+30A-30C, U+326-328, U+1E80-1E85, U+1E9E, U+1EF2-1EF3, U+2020, U+20B9, U+2113'],
  [extra, 'U+2D8-2D9, U+2DB, U+312, U+394, U+3A9, U+3BC, U+3C0, U+2021, U+2030, U+212E, U+2202, U+220F, U+2211, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+266A'],
];

/** The longest anyone waits for fonts before the page works without them. */
const WAIT_MS = 3000;

async function keep(url: string, unicodeRange: string): Promise<void> {
  const bytes = await (await fetch(url)).arrayBuffer();
  const font = new FontFace('Atkinson Hyperlegible Next Variable', bytes, { weight: '200 800', unicodeRange });
  document.fonts.add(await font.load());
}

/** Settles once every font is in. One that fails or is slow never locks people out. */
export async function fontsReady(): Promise<void> {
  const all = Promise.allSettled([...[...document.fonts].map((font) => font.load()), ...RARE.map(([url, letters]) => keep(url, letters))]);
  await Promise.race([all, new Promise((done) => setTimeout(done, WAIT_MS))]);
}
