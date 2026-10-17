# Review invariants

- `createTour().skip()` begins with `if (state === 'off') return`. Calling it while inactive is a strict no-op. It does not mark onboarding complete or reset controls in that state.
- App controls use stable per-app and per-flow DOM maps. A rate-rank change must not remove a focused connection. Actual connection disappearance can remove its row.
- Search filters the picker, while exact normalized app identity controls scene visibility. Missing and empty process names use the explicit Unknown app group.
- Species legend and aggregate totals remain network-wide during app selection; the selection banner calls out network-wide totals. The app panel states the selected displayed-flow count.
- Habitat coral is static scenery. Existing interactive listener coral remains observed service data. No ambient swimmers are fabricated.

## Aquarium iteration
- The reef is a bounded visual sample, not an exhaustive connection table. At most 150 active bodies and 300 total bodies including departures. Under exceptional churn, new arrivals retry on subsequent samples rather than popping visible departures. Offscreen departures are reclaimed before admitting new flows, independent of motion. Class changes never update an old body with the new class's stats when capacity is full.
- Paused SSE samples are recorded but return before applySnapshotToScene; background tabs may continue sampling while drawing is stopped.
- HTTPS has five deterministic visual appearances. Protocol classification and exact application filtering remain unchanged. Closed connections are allowed to cruise out of sight.

## Fish anatomy caches

- `species.js` material cache includes class, color, transparent opacity, map name, and vertexColors. Fish membranes use opacity .86, vertexColors true, DoubleSide. Body meshes use opaque material; these calls cannot alias.
- `rigFish` is only called while the creature root is identity. Every source geometry comes from stable module caches (`GEO` or anatomy cache), with fixed authored child transforms. Flow variation is applied to the outer creature group after rigging. Do not introduce random source transforms or uncached source geometry without changing cache ownership.
- A fish's skinned parts share one skeleton, disposed once per creature. Immutable geometry is shared across spawns; tests assert equal geometry references across repeated builds. Skeleton state is never shared between animals.
