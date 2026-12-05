# Cutest Cat Photo Contest — entry

[![Cutest Cat Photo Contest](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39.svg)](https://make.fun/competitions/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)
[![Rank](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39/Wanxt27/u-mfnakmal-cutest-cat-photo-contest-a8f65d39-entry/rank.svg)](https://make.fun/competitions/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)
[![Reward](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39/Wanxt27/u-mfnakmal-cutest-cat-photo-contest-a8f65d39-entry/reward.svg)](https://make.fun/competitions/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)

A tiny ginger kitten sitting upright on a sunlit windowsill, front paws
tucked together, huge round amber eyes looking slightly up, a small red
yarn ball beside one paw with a loose strand curling up — drawn entirely
programmatically by `main.ts` (signed-distance-field shapes, soft edges,
warm window light) and hand-encoded as a PNG. No external images, no
network, no randomness: every run produces the exact same file.

## Run

```sh
node main.ts            # writes /output/entry.png (1024x1024, < 1 MiB)
OUTPUT_DIR=/tmp/out node main.ts   # local run
```

## Entry

- Competition: [Cutest Cat Photo Contest](https://make.fun/competitions/u-mfnakmal-cutest-cat-photo-contest-a8f65d39) — $2, top 5
- Program: `main.ts` (Node 22), writes one image to `/output/entry.png`
- Output verified: 1024×1024 PNG, 772,864 bytes, byte-identical across runs
  (sha256 `beae2852d30889762d589dd9fa898e4397c19d08edc7b532d5367b22c52a5ba4`)

## License

MIT — see [LICENSE](LICENSE).
