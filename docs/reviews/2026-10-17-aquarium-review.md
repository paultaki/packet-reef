# Aquarium iteration review

Scope: public/app.js, public/fish.js, public/interact.js, test/swimming.test.js. Art, SVG controls, CSS, and responsive presentation separately checked in the browser. Series: 6b074241-1662-4e57-81ce-3f8985cc6d2a. Initial oversized packet rejected before dispatch and narrowed once.

## Round one, verbatim

VERDICT: FINDINGS:3

1. **Medium — public/fish.js, `applySnapshot` (`this.creatures.size < CAP * 2` guards on both the class-swap and the spawn branch)**
   Failure scenario: the retired pool now counts toward a hard 300 ceiling, but dying bodies are only drained by `update()` at `speed = max(5,…) * motion`. With the tank paused (`motion = 0.05`, per the existing pause invariant) a fish dying at one edge needs ~72/0.25 ≈ 290 s to cross and exit; with the tab hidden (`rafLive = false`) nothing drains at all while snapshots keep arriving. One hard rewind/churn (150 live → 150 dying + 150 new, exactly what test 4 constructs with zero `update()` calls) fills the map to 300; every subsequent new flow is silently dropped (`alive < CAP` is true but `size < 300` is false) and whale-shark promotions are skipped so `updateFromFlow` is applied to a mismatched-class body. This reintroduces the "map full of corpses, tank repopulates with nothing" regression the surviving comment above `alive` explicitly warns against — the old code shrank corpses in ~1.2 s and never gated spawns on total size. Fix: gate on `alive` only, or force-retire/shrink the oldest dying creatures when the pool is saturated (the bound must not depend on `motion`).

2. **Low — public/fish.js, recycle block (`while (frustum && frustum.intersectsSphere(...) && Math.abs(g.position.x) < 240) … += 8`)**
   Failure scenario: placement after wrap is camera-dependent with a hard 240 cap but no guarantee of being outside the view. OrbitControls lets the user orbit to look along the x axis or zoom out; then every candidate x on the opposite side is inside the frustum and the loop either (a) stops at |x| = 240 with the fish still visible (onscreen recycling the diff claims to prevent) or (b) places it ~200 units out, after which the live fish needs ~170 s at the 1.2 floor speed to return. Outbound travel is likewise unbounded while inside the frustum (the exit condition requires `outside`), so live swimmers can drift arbitrarily far along the view axis. Clamp placement to a sane radius and fall back to visibility-off/instant reposition when no offscreen slot exists.

3. **Low — public/app.js, `appPanel.addEventListener('keydown', …)` (only `Escape` is intercepted)**
   Failure scenario: the diff adds the first text input (`#app-search`) and routes focus into it on open, but stops propagation only for Escape. All other keystrokes typed into the search field bubble to `document`, where the existing single-key shortcuts live (the frame() comment references the `'c'` cinema key; pause/day-night/sound keys likely too). Typing "chrome" or "slack" in the search box will fire those handlers unless each already ignores `event.target` inputs — nothing in this diff guards it. Either stop propagation for all keydown events inside the panel or check `e.target.matches('input')` in the global handlers.

--- anomalies ---
none

## Adjudication

1. Accepted the class mismatch and capacity reclamation issues. Class swaps always retire the old body without updating it with mismatched stats. Offscreen departures are reclaimed at snapshot admission even without movement. Retained a bounded visual sample: when all slots remain onscreen, arrivals retry next sample. An unbounded pool or popping visible departures would violate performance or Paul's requested continuity. The paused-live-churn premise is inaccurate: paused SSE records history but returns before applying snapshots. Added saturation and reclamation regression tests.
2. Accepted arbitrary re-entry cutoff and unnecessary travel distance. Search now begins at the opposite tank boundary, not the mirrored outbound distance, and continues until the full bounding sphere is outside the finite camera frustum. Camera far plane is 220; user orbit distance is capped at 60.
3. Accepted. Drawer keydowns stop propagation; Escape also works globally when focus leaves the panel after Show all. Opening the drawer cancels tours. Typed chrome in the browser and verified no cinema transition.

Fix checkpoint: 2df8c89454f9e63657b4de4453120d0cdb0982b7. Verification: 66 tests pass, syntax and diff checks, live desktop and 390px iframe preview.

## Round two, verbatim

VERDICT: FINDINGS:3

**1. Medium — public/fish.js:349 (`flockYaw` return)**
`(this.dir === 1 ? 0 : Math.PI) + clamp(atan2(-vz, |vx|), -.3, .3)` inverts z-steering for leftward schools. Position integrates `z += -sin(yaw)·speed`; for `yaw = π + δ` that is `+sin(δ)`, and `sign(δ) = sign(-vz)`, so actual z-velocity ∝ `-vz`. For `dir === 1` (`yaw = δ`) it is correctly ∝ `vz`. Result: for `dir === -1` HTTPS/DNS/tcpOther schools, separation pulls fish *toward* neighbours in z and alignment anti-aligns, producing overlapping/oscillating leftward shoals. Old `atan2(-vz, vx)` was correct in both directions; fix is `Math.PI - clamp(...)` for the leftward branch.

**2. Medium — public/fish.js:596 (`this.creatures.size < CAP * 2`) with app.js:424–431 (`visibilitychange` stops rAF only)**
Departures are only cleared by (a) `Creature.update` driving them past `BOUNDS_X` and out of the frustum, or (b) the snapshot reclaim loop, which also requires them to already be offscreen. When the tab is hidden, `rafLive=false` stops `reef.update` but SSE keeps calling `applySnapshot`, so dying bodies freeze onscreen and the pool fills to 300 under normal churn; thereafter every new flow is rejected (`else if (alive < CAP && size < 300)` falls through) for as long as the tab stays hidden, and on return the tank shows a stale, under-populated set that only recovers as the 150 frozen departures crawl out. The same starvation applies to history scrubbing while paused (the old comment documents scrub calling `applySnapshot`; `motion = 0.05` makes a departure take ~150 s to exit). The prior round's rebuttal covers paused *SSE* only, not the hidden-tab path. Gating `applySnapshot` while hidden (as pause already does), or letting dying bodies advance independently of `motion`, would close it without popping visible fish or lifting the bound.

**3. Low — public/fish.js:120–123 vs 143–146 (constructor)**
`this.yaw` is derived from the random `this.dir` *before* `updateFromFlow(flow)` runs and may override `dir` (upload-heavy → -1, icmp → 1). Spawn x is then chosen from the corrected `dir`, but `yaw` still faces the other way, so e.g. an upload-heavy flow spawns at the right edge (`x ∈ [16,36]`) facing +x and swims outward for ~1–2 s while `lerpAngle` turns it. If it crosses `BOUNDS_X` before completing the turn, the new recycle rule (`|x|>BOUNDS_X && x·cos(yaw)>0 && outside`) teleports it to `-BOUNDS_X`, where the still-turning heading then trips the rule again, giving a double wrap on entry. Compute `yaw` after `updateFromFlow`.

--- anomalies ---
none

## Final adjudication

All three accepted and the exact prescriptions applied in 80774a24a82bf423ce02eb1aa9bc2d4c5bd4123a. Leftward steering subtracts the angular offset; hidden live samples record history without applying snapshots; initial yaw follows updateFromFlow. Added directional-separation and initial-heading regression tests. 68 tests pass. No risky surface changed. Closed under the skill's verbatim-fix exemption rather than requesting another model round. Both finding rows closed with severity counts and fix SHAs. This is not a clean final model verdict.
