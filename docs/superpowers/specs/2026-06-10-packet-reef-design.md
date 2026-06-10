# Packet Reef — Design

**Date:** 2026-06-10
**Goal:** A live 3D underwater scene in the browser where sea creatures are a direct, accurate representation of the Mac's real network traffic at any given moment.

## Truthfulness model (core invariant)

Every creature maps **1:1 to a real active network flow** (a TCP/UDP connection observed by `nettop`):

- **Species** = traffic class, derived from the flow's remote (or well-known local) port.
- **Size** = pulses with the flow's live throughput (log scale).
- **Swim direction** = the flow's dominant direction this sample: net inbound (download) swims left→right, net outbound (upload) right→left, balanced flows meander.
- **Lifecycle** = creature spawns when the flow first carries bytes, lingers ~8 s after the flow goes quiet (so sub-second DNS queries are visible as a dart-through), then fades out.
- **Whale shark** = any flow sustaining > 1.5 MB/s for 3+ samples is promoted to a whale shark with a floating tag naming the owning process.

Nothing in the scene is decorative traffic. If the network is silent, the reef is empty except ambient scenery.

## Why nettop (not tcpdump)

`/dev/bpf*` is root-only on this machine (no ChmodBPF), so tcpdump would need sudo on every launch. `nettop`:

- needs **no privileges**,
- reports per-connection cumulative bytes in/out each second (we diff samples for rates),
- attributes every connection to a **process name** — something tcpdump cannot do.

Trade-offs accepted: 1 Hz sampling (frontend animates continuously and interpolates), no ICMP visibility (documented; species table keeps `icmp` for a future packet-capture backend).

## Architecture

```
nettop -P -n -L 0 -J ...  (child process, CSV stream, 1s samples)
        │ lines
        ▼
lib/nettop.mjs      stream-parse CSV → {proc, pid, proto, local, remote, bytesIn, bytesOut}
        ▼
lib/classify.mjs    port/proto → traffic class (pure lookup table)
        ▼
lib/aggregate.mjs   diff cumulative counters, track flow lifecycle, build per-class
                    rates + totals + top processes  (pure, unit-tested)
        ▼
server.mjs          zero-dep Node http server: static files + SSE /events (1 Hz JSON)
        ▼
public/             Three.js (CDN importmap, no build step)
  app.js            boot + SSE client + sim wiring
  ocean.js          environment: water gradient, god rays, caustics, bubbles, snow, kelp
  species.js        procedural low-poly geometry per species + class→species registry
  fish.js           creature lifecycle, swimming behavior, schooling bias
  hud.js            legend (live rates per class), totals, top talkers, status
```

- **SSE not WebSocket**: one-directional server→browser is all that's needed; built into `http`, zero dependencies.
- **Loopback excluded** (else the visualizer's own SSE stream feeds back into the scene).
- Flows list capped at top 150 by rate (HUD notes truncation if it ever triggers).

## SSE payload (1 Hz)

```json
{
  "ts": 1760000000000,
  "mode": "nettop",
  "totals": { "inBps": 0, "outBps": 0, "conns": 0 },
  "classes": { "https": { "inBps": 0, "outBps": 0, "flows": 3 } },
  "top": [ { "proc": "Chrome", "bps": 0 } ],
  "flows": [ { "id": "h1x", "cls": "https", "proc": "Chrome",
               "inBps": 0, "outBps": 0, "remote": "1.2.3.4:443" } ]
}
```

Flow `id` is a stable hash of (proc, tuple) so creatures persist across samples.

## Species registry

| Class | Match | Creature |
|---|---|---|
| https | tcp/443 | Blue reef tang (schools) |
| quic | udp/443 | Jellyfish |
| http | tcp/80 | Clownfish |
| dns | tcp+udp/53 | Neon tetra (tiny, darting) |
| local | udp 5353/1900/5355/137/138/3722 | Seahorse (bobs near kelp) |
| ssh | tcp/22 | Moray eel |
| mail | tcp 25/110/143/465/587/993/995 | Manta ray |
| ntp | udp/123 | Sea turtle |
| vpn | udp 500/4500/51820, tcp 1194 | Octopus |
| icmp | (future packet backend) | Pufferfish |
| tcpOther | other tcp | Silver mackerel |
| udpOther | other udp | Squid |
| bigflow | >1.5 MB/s sustained ×3 samples | Whale shark + process tag |

## Art direction

“Stylized deep-lagoon dusk”: oklch deep-teal→abyss gradient, additive god-ray shafts, animated caustic shimmer on a sandy floor, marine-snow particles, rising bubbles, kelp. Creatures are flat-shaded low-poly with fresnel rim light. Fixed cinematic camera with gentle sway + damped OrbitControls for poking around. Glassy dark HUD cards, grotesk type, tabular numerals. `prefers-reduced-motion` disables camera sway and calms motion. DPR capped at 2, fog-limited draw distance, shared geometries, hard creature cap of 150.

## Error handling

- nettop exit/parse failure → SSE `status` event + automatic respawn with backoff.
- Cumulative counter reset (process restart) → negative delta treated as new baseline (0).
- Flow missing from a sample → retained 3 samples, then closed (frontend then runs linger+fade).
- Malformed CSV lines ignored; wildcard/unconnected UDP rows classified by local port when well-known.
- Browser SSE drop → auto-reconnect (native EventSource) + HUD status dot.

## Testing

- `node:test` units for: nettop line parsing (ipv4, ipv6 `%iface` + `.port` form, wildcards), classifier table, aggregator (delta math, counter reset, flow lifecycle, top talkers).
- Visual: launch server, drive real traffic (curl HTTPS downloads, `dscacheutil`/`dig` DNS), screenshot at 1440/768 widths, verify legend rates and creature population match `/api/state`.

## Out of scope (v1)

Per-packet capture backend, click-to-inspect a creature, historical timeline, geo-mapping of remote IPs, non-macOS support.
