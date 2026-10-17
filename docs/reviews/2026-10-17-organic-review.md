# Organic creature review

Series: 8c5419f5-a3c0-4d6e-b62c-6a301854c355. Scope: species.js, fish.js, swimming.test.js. Local only.

## Round one, verbatim

VERDICT: FINDINGS:3

1. **Medium — public/species.js:265-266 (fin), 322-325 (eel), 338/564-567 (mackerel/squid)** — GPU body wave is applied only to `sculpt` meshes (`swim:true`), but every attached part is rigid: `fin()` membranes/rays (`mat(color,…)` without `swim`), the `tail` groups (mackerel cones at x=-1.15, fin tails at x=-0.9/-1.0/-1.15), `eyes()`, and the moray dorsal fin spanning x -2.8…0.25. In the shader, `tailWeight` saturates to 1 for `position.x < -1.15`, so the body tail is displaced ±0.13 in z while the tail group stays at z=0 and the dorsal plane stays at z=0 — the tail fin visibly detaches from the body end every beat and the moray dorsal pokes through the undulating body (body half‑width there is 0.05–0.17). The body wave phase (`uCausticTime*5.0`) is also unrelated to the JS tail beat (`t*6*rate*beatRate+ph`), so body and tail fin beat out of sync per individual. Failure: the "continuous eel shape" intent is broken at exactly the segment the shader moves most.

2. **Low — public/species.js:257, 281** — `FIN_RAYS` is a module‑global `LineBasicMaterial` created outside `mat()`, so it is never registered in `MATS`/`SPECIES_MATS` under `currentCls`. Every species' fin rays share one material not owned by any class. Failure: the legend spotlight / night dimming (which iterate `SPECIES_MATS` and restore from `base`) leave rays on dimmed species unchanged, and any per‑species material disposal path skips it (or, if a creature teardown traverses children and calls `material.dispose()`, it disposes the one global material shared by all live fins). Violates the "materials shared per class" invariant.

3. **Low — public/species.js:322, 538, 564** — `eel(c)`, `mackerel(c)`, and `squid(c)` now ignore the passed species color `c` for the body (`sculpt('moray',…,0x718353)`, `sculpt('mackerel',…,0x7ca7b1)`, `sculpt('squid-mantle',…,0xc47c99)`), while `squid` still uses `c` for its six tentacles. Failure: squid mantle and tentacles are two unrelated palettes, and the body color for these classes no longer tracks the per‑class color that `buildCreature`/the legend hands in, so a class recolor or legend swatch stops matching the rendered creature.

--- anomalies ---
- native dispatch hook did not pre-log this Claude review; courier added the pending row

## Adjudication

All accepted. Wave deformation restricted to the continuous moray; removed its separate dorsal membrane and kept the head stationary. Fin-ray lines removed. Registry palettes now supply eel and squid colors consistently. Octopus posture additionally corrected after close-up visual inspection. Fixed in 6fbd496b3a1e5179bf873d86760c2f3bf94481f9. 69 tests pass; live reef and temporary specimen-page checks showed no rendering errors. Temporary inspection page removed. A round-two dispatch was blocked before launch until the prior ledger row was closed; corrected and dispatched with a fresh ID.

## Round two, verbatim

VERDICT: FINDINGS:2

1. **Medium — public/species.js ~L540 (`octopusArm`, `root.rotation.set(0, -angle, Math.PI - .35)`)**
   Failure scenario: all eight octopus arms point *inward* toward the body axis, converging and intersecting under the head instead of radiating outward.
   Why the diff causes it: Three's default Euler order XYZ applies Rz first, then Ry. Rz(π−0.35) maps the arm's local +Y (along-arm) to (−sin0.35, −cos0.35, 0) = (−0.343, −0.94, 0); Ry(−angle) then yields (−0.343·cos a, −0.94, −0.343·sin a), i.e. exactly opposite the root's spoke position (0.3·cos a, ·, 0.3·sin a). The curl's local +X (the 0.23→0.44 hook) maps to (−0.94·cos a, ·, −0.94·sin a), also inward. With ~1.15 units of arm length and 0.343 inward slope, tips cross the center axis (0.39 > baseR 0.3), so the arms pile through each other and through the mantle/head. The previous spoke rotation was replaced without compensating sign (needs Rz = −(π−0.35) or Ry = π−angle to face outward).

2. **Low — public/species.js ~L82 (swim vertex injection: `sin(uCausticTime*5.0 - position.x*3.1 + modelMatrix[3].z*.31)`)**
   Failure scenario: the moray's body wave propagates from tail toward head, which is the kinematics of a fish swimming *backward*, while the creature translates forward (+X) — reads as sliding rather than swimming.
   Why the diff causes it: constant phase ωt − kx = C gives x = (ωt − C)/k, increasing with t, so crests travel toward +X. The sculpt places the head at x≈+0.78 and the tail at x≈−3; anguilliform undulation must travel head→tail (−X). Sign of the `position.x*3.1` term is inverted (should be `+ position.x*3.1`).

--- anomalies ---
none

## Final adjudication

Both accepted and exact prescriptions applied in 7eba88364b6874a9aca14bd9bcf92a32cc8f2767. Added a regression check that all eight arm tips extend outward and downward. 70 tests pass. Closed under the verbatim-fix exemption; no final clean model verdict claimed. The creatures remain stylized procedural models, not photorealistic assets. No measured FPS or physical-device claim.
