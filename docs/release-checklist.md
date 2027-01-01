# Before publishing

Automatic checks cover Chromium, Firefox and WebKit on computers. These need a person.

## Decide

- [x] The final name, and that it is free to use
- [x] Where it will live: GitHub Pages for now. Cloudflare Pages can send the security headers in `public/_headers`. GitHub Pages can't, and relies on the copy of the policy inside the page.

## Real devices

- [ ] iPhone, Safari: add a 24-megapixel photo and save the result to Files
- [ ] iPhone, Safari: 24-megapixel PNG, and conversion to WebP. These are planned to need more than 300 MB, so watch for the page reloading by itself
- [ ] iPhone, Safari: choose photos from the library, HEIC ones too. They should arrive as JPEG
- [ ] iPhone, Safari: open the page, turn on airplane mode, compress; then close it, open it again and compress
- [ ] Android, Chrome: the same four
- [ ] Safari on a Mac: drop a folder, compare, save all
- [ ] Firefox: save one picture as WebP. It should be saved, not only opened in a tab

## Other programs

- [ ] The zip opens in Windows Explorer, with Unicode names intact
- [ ] The zip opens in macOS Finder, with Unicode names intact
- [ ] Results open in Photos, Preview and an image editor

## Without a mouse, without seeing

- [ ] NVDA or VoiceOver: add pictures, hear one summary per batch, save
- [ ] Keyboard only, at 200% zoom
- [ ] Windows high contrast

## The files

- [ ] The last run of `check` on `main` passed
- [ ] The published files are the `site` artifact from that run
- [ ] After publishing: the browser's console shows only the two notes about a blocked `data:` address, which is the page testing its own lock, and the `.wasm` file is served without being changed
- [ ] After publishing: publish once more and see "New version ready"

## If a broken version is ever published

Publish [emergency/sw.js](emergency/sw.js) in place of the site's `sw.js`, and leave the rest. Everyone who opens or reloads the page gets a clean start. After a day or two, publish a good version as usual.
