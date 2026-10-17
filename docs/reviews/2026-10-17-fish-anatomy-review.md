# Fish anatomy and swimming review

## Verification

75 tests pass. New checks cover finite skin geometry, normalized weights, steady heads with moving tails, independent skeleton state, shared geometry across repeated builds, opaque body versus translucent double-sided fins, single skeleton disposal, and bilateral ray wing animation. Syntax and whitespace checks pass. Live browser: specimen sheet and reef render without console errors; paused clownfish click opens the matching inspector and close view; resume returns to live. No measured FPS or physical-device claim.

## Reviewer output (verbatim)

```text
VERDICT: FINDINGS:2

1. **Low — public/fish-anatomy.js:29 vs :49** — `membrane()` requests `mat(color,{vertexColors:true,side:DoubleSide,transparent:true,opacity:.86})` while `curvedBody()`/`sculpt` request `mat(color)` for the same color values (e.g. body color reused for anal/tail/pectoral fins, `0x247fae` tang). Context says `mat` is a process-lifetime cached helper; if its cache key is color-only (as the one-arg call sites imply), whichever caller runs first wins: fins get the opaque single-sided body material (vertex `color` attribute ignored, back faces culled → fins vanish from one side), or the body gets a translucent vertex-colored material. The diff introduces the mixed-option calls against a shared cache without keying on options; verify `mat` keys on the option set or give membranes a distinct cache key.

2. **Low — public/fish-anatomy.js:60** — rig cache key is `geometry.uuid + matrixWorld.elements.join(',') + length`. Entries are never evicted. For `buildReefFish` this is bounded, but `rigFish` is also called from species.js for moray/whale shark; any per-animal variation in a source mesh's local transform or a non-cached geometry (fresh uuid) produces a new baked+skinned geometry per spawned animal that lives for the process lifetime (not `ownGeo`, so `dispose()` at fish.js:548 never frees it). With CAP=150 and continuous churn this is a slow leak. Key on a stable species/part identifier, or mark non-cache-hit rigged geometries `ownGeo` so dispose releases them.

--- anomalies ---
- native dispatch hook did not pre-log this Claude review; courier added the pending row
```

## Adjudication

Both findings discarded after checking actual call sites. First: mat is not color-only; it includes opacity and vertexColors, distinguishing these membranes from opaque bodies. Second: moray and whale sources also use cached geometry and constant authored transforms before outer per-animal variation. There is no fresh UUID or random source transform in these paths. Tests now verify repeated rigged builds reuse geometry and body/fin material separation. These constraints are recorded in 2026-10-17-invariants.md. No code fix was necessary and no repeat dispatch was needed.

Series: 06bf955d-90ec-403c-9665-8723a0ed7cd2
Review: fce84ec4-a9b2-4808-af92-017aed07cb59
Scope: fish-anatomy.js and fish.js, with species call-site context in brief. Species geometry also received primary source inspection, tests, and browser visual checks.
