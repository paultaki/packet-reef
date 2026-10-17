# Review invariants

- `createTour().skip()` begins with `if (state === 'off') return`. Calling it while inactive is a strict no-op. It does not mark onboarding complete or reset controls in that state.
- App controls use stable per-app and per-flow DOM maps. A rate-rank change must not remove a focused connection. Actual connection disappearance can remove its row.
- Search filters the picker, while exact normalized app identity controls scene visibility. Missing and empty process names use the explicit Unknown app group.
- Species legend and aggregate totals remain network-wide during app selection; the selection banner calls out network-wide totals. The app panel states the selected displayed-flow count.
- Habitat coral is static scenery. Existing interactive listener coral remains observed service data. No ambient swimmers are fabricated.
