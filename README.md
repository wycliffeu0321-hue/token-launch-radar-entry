# Launch Radar — Token Launch Radar
A token launch radar that runs offline: it reads a sealed DefiLlama snapshot (758 protocols, as of 2026-11-14), derives each category's median market-cap-to-TVL multiple from the snapshot's own tokenized protocols, and ranks 180 pre-token launch candidates by implied value — TVL × category multiple × growth, age and chain adjustments — excluding wrapped, staked and bridged products of tokens that already trade. Every row carries a concrete farm plan with costs and weekly time.
Run it with: MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json> — it writes board.json, data.js, the dashboard and dossier.json to the output directory. Open dashboard/index.html from the output to browse the board, a detail view per protocol, and filters.
[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wycliffeu0321-hue/token-launch-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wycliffeu0321-hue/token-launch-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01)
Entered in [Build the best token launch radar](https://make.fun/bounty/token-radar-01) on make.fun.
