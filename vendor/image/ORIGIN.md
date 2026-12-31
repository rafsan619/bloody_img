# Where this came from

Copied from `pkg/image` in https://github.com/anomalyco/blood, tag `v0.0.28`, commit `c3b7430d145ebedb7248e0b92a86780d14c8c211`. MIT licence, see `LICENSE`.

Changes made here:

- Left out `cabi/` and every `*_tests.blood` file.
- Removed `test_caps` and `test_deps` from `package.blood`.
- `decode.blood` and `probe.blood` open only PNG, JPEG and WebP. The other readers are never reached, so they stay out of the module: about 36 KB less after gzip, and less code reading untrusted files.

Why a copy: fetching Blood packages fails on Windows with a fresh cache (https://github.com/anomalyco/blood/issues/13748).
