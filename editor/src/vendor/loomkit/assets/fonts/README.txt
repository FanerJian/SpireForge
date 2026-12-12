LoomKit SC

Source https://github.com/google/fonts/tree/main/ofl/notosanssc
Upstream Noto Sans SC variable font, version 2.004
Copyright 2014-2021 Adobe. License SIL Open Font License 1.1, see OFL.txt.

This distribution contains a renamed WOFF2 subset covering ASCII, GB2312
and characters present in the LoomKit component/gallery source at build time.
Other characters use the project's system-font fallback.
The variable weight range is 100-900. The optional asset is about 1.9 MiB.

Rebuild with FontTools and Brotli installed in a Python environment
python scripts/subset-font.py path/to/NotoSansSC.ttf
pnpm build

Load through useFont(new URL('./vendor/assets/', import.meta.url)).
The regular JavaScript build uses the bundled WOFF2 directly.
