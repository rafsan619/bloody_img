# How it works, and what went wrong on the way

Bloodpix makes pictures smaller inside your browser. This page explains how, for anyone who is curious. You don't need to know anything about image formats.

## Why screenshots shrink so much

A PNG can describe a picture in two ways. Usually it stores every pixel as its own mix of red, green and blue. But it can also store a short list of colours and then, for every pixel, only a number: "colour 7, colour 7, colour 12". That takes a third of the space or less before any packing, and it packs far better too.

The catch is that the list holds at most 256 colours. A screenshot can easily have 10,000, mostly from the soft edges of letters. So the real work is choosing 256 or fewer that nobody can tell from the originals.

Browsers can already save smaller JPEGs on their own. None of them can do this for PNG. That gap is why Bloodpix exists.

## Choosing the colours

1. **Count.** Go through the picture once and count every colour.
2. **Split.** Put all colours in one box. Cut the box with the most error in two, where the cut helps most. Repeat.
3. **Settle.** Move each chosen colour to the middle of the pixels that use it, a few times over.
4. **Stop early.** Look for the fewest colours that still meet the quality you asked for. Fewer colours make a smaller file.
5. **Rescue small things.** Check whether something small lost its colour, and give it a place of its own.

Steps 2 and 3 come from papers that are decades old: Wu in 1991, and Lloyd's k-means. Step 5 is ours, and it is there because of a mistake.

## The red badge that turned brown

The first version looked great in our numbers. Then a reviewer made a picture of an inbox. Its small red badge had turned brown.

Two things had hidden that from us. The badge was a few dozen pixels among a million, so getting it wrong hardly changed the average error. And the score we trusted, SSIM, only looks at brightness. By that score, the picture was nearly perfect.

Now every colour that covers a small but solid area is checked on its own, and the tests include a badge, thin lines and coloured text at three sizes. The lesson: a good average can hide the one thing a person looks at first.

## The comparison that flattered us

We measured against [sharp](https://sharp.pixelplumbing.com), a well-known image library, and came out 25% smaller. That was too good, so we had it checked.

The settings we had given sharp made its files larger than they needed to be: it was adding fine noise to hide colour steps, and it was not using its strongest packing. On its best settings and at equal quality, the gap was a few percent. We were also testing on the pictures we had tuned for, so we had new ones made.

After fixing the faults that the new pictures showed, the fair numbers are **6% on our own ten pictures and 4% on the others**. Those are the ones we quote, and the [results](results/gate2.md) list each picture where sharp still wins.

## The test that tested nothing

Before trusting a young language with files from strangers, we fed it 10,000 damaged pictures. It passed. It also meant nothing: because of how the random numbers were picked, nearly every change landed on the first byte, so the files were turned away before anything was read. Over a quarter had not been changed at all.

The fixed test damages files evenly, skips any that come out unchanged, and counts how many got past the first look. It now runs on every change, with new damage every night.

## Photos

JPEG already throws away what eyes miss, so there is less to gain. Bloodpix saves the picture with Blood's encoder, which matches the usual library pixel for pixel, and then rewrites its code tables.

A JPEG writes common patterns in short codes and rare ones in long codes, a bit like Morse. Most encoders use one general table for every picture. Bloodpix counts what this picture really uses and makes a table to fit. Files get 1 to 6% smaller, and not one pixel changes.

## Erased, but still there

When someone erases part of a picture to make it see-through, many programs keep the old colours and only mark them as invisible. Anyone with the file can bring them back.

Bloodpix wipes those colours. If a file would have been returned unchanged because it was already small, it is saved again when it still holds something like that. [SECURITY.md](../SECURITY.md) lists the two kinds of files where this does not happen.

## Keeping the promise about privacy

"Your files never leave your device" is easy to write. So the page gives up the ability to upload, download or load anything. It does that once it has what it needs, with a security rule, and a page can add such rules but never take one back. The workers that open your pictures are only started after that, so they are bound by it too.

The tests don't ask the page whether it worked. They run a server, try some twenty ways to reach it, and read the server's own log. Our first rule had gaps: a review found that a script or a stylesheet could still have been loaded from our own site. Two things no rule can forbid, going to another address and WebRTC, so the page simply doesn't contain them.

One surprise came from a file name. A picture called `Łódź.png` made the browser fetch another font file, for the letter Ł, after the pictures had arrived. It gave nothing away except that some unusual letter was needed, but it broke the promise. All fonts are now loaded first.

## Why Blood?

[Blood](https://github.com/anomalyco/blood) was published days before this project started. We wanted to know whether it could do real work.

It could. The module is 298 KB gzipped, never asks the browser for anything, and gives byte-for-byte the same results on Windows and Linux. It opens, shrinks and saves a 12-megapixel photo in about a third of a second.

It is also pre-alpha. Five releases came out in five days, each with changes that break code. Its package fetching fails on Windows, so its image library is copied into this project. And Clang, which it builds on, has had versions that silently got results wrong, which is why the exact bytes of every test picture are checked on every change.

We make no claim that Blood is smaller or faster than Rust or C++ in general. We didn't write this twice.

## Read on

- [The design](design.md), with what we chose and what we left out
- [Gate 1](results/gate1-notes.md): is the language up to it?
- [Gate 2](results/gate2.md): is it worth using?
- [Tuning the colours](results/palette-tuning.md)
- [The build plan](build-plan.md), kept as it was followed
