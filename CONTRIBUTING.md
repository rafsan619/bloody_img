# Helping out

Thank you for looking. Small, focused changes are the easiest to take in.

## The most useful thing: a picture that goes wrong

Open an issue with the picture, the settings, and what you expected. Please only attach pictures you are happy to make public, because GitHub issues are. If a picture is private, try to make a harmless one that shows the same fault.

## Good first things

- Try it on a real phone and say what happened. Nobody has yet: see the [release checklist](docs/release-checklist.md).
- Add a screenshot type that the [tests](test/corpus/SOURCES.md) don't have.
- Translate the page. All its sentences are in [`src/ui/copy.ts`](src/ui/copy.ts), and a few are in the files beside it.

Bigger ones, in the order we would take them:

1. A "Save as JPEG" button on PNGs that are really photos
2. Progressive JPEG, which closes part of the gap to MozJPEG
3. HEIC in Safari, the one main browser that can open it
4. Keeping camera details, as a choice
5. "Fit under this size"

## Set up

[Windows](docs/setup-windows.md), or the steps in [check.yml](.github/workflows/check.yml) for Linux. Then:

| Command | What it does |
|---|---|
| `npm run check` | Builds the module and runs the Blood, type and Node tests |
| `npm run build:release` | Builds the small module that the site uses |
| `npm run build` | Builds the finished site |
| `node scripts/browser-tests.mjs chromium` | Browser tests. First run `npm run build:release`, then `npx vite build` with `UI_TEST=1` set, and once `npx playwright install chromium` |
| `npm run gate1`, `npm run gate2` | Measures correctness, speed and size |

## What a change needs

- A test that fails without it.
- No claim without a number, and no number without the way to get it again.
- The module stays at or under 300,000 bytes gzipped, asks the browser for nothing, and never crashes on a damaged file.
- No new dependency that ends up on the page, and nothing that makes a request.
- Plain words on the page. Say what happened and what to do.
- **Never read or copy code from libimagequant or pngquant.** They are GPL or commercial. The colour reduction here is written from published papers, listed in the [design](docs/design.md).

If a change alters the files that come out, run `UPDATE_GOLDEN=1 node --test test/engine/golden.test.ts` and say why in the pull request.
