# Security

## Report a problem

Please don't open a public issue for something that could expose people's pictures or private details. Use **Report a vulnerability** on this repository's Security tab. If that button is missing, open an issue that only says you have found a security problem, without details, and we will arrange a private way.

These matter most:

- a picture, or anything about it, leaving the device
- private details, or erased parts of a picture, surviving in a saved file
- a picture that makes the page run someone else's code

## How people are protected

- Before it takes a picture, the page blocks itself from uploading, downloading or loading anything more.
- Pictures are opened by a module that has no access to the page, the network or files. It runs in a background worker with a time limit, and is thrown away after any crash.
- No code comes from other sites, and there are no analytics.
- The published files are built by GitHub from this repository, twice, and compared.

## What we know is not covered

- Blood, the language of the module, is pre-alpha, and its memory checks have [known gaps](https://github.com/anomalyco/blood/blob/v0.0.28/.github/SECURITY.md). The sealed module is there to contain that.
- No rule can stop a page from going to another address or using WebRTC. This one contains neither.
- Browser extensions can see any page.
- Data hidden on purpose inside a picture's compressed data is not found when the original is returned unchanged.
- Colours hidden under clear areas are wiped from everything that is saved again, but stay in moving pictures and in lossy WebP files that are returned unchanged.
