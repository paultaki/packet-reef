# Packet Reef 🪸

A live 3D underwater scene where the sea life **is** your Mac's network
traffic. Every creature maps 1:1 to a real network flow observed by macOS
`nettop` — no sudo, no kernel extensions, zero npm dependencies.

```bash
npm start          # → http://localhost:7333
```

## How to read the water

| You see | It means |
|---|---|
| A creature exists | A real connection is active (or closed <10 s ago) |
| Species | Traffic class (see legend below) |
| Size pulsing | That flow's live throughput (log scale) |
| Swims → right | Mostly downloading |
| Swims ← left | Mostly uploading |
| Meandering | Balanced / idle chatter |
| **Whale shark + name tag** | A flow sustaining > 1.5 MB/s — tagged with the app that owns it |

| Creature | Traffic |
|---|---|
| Reef tang (schools) | HTTPS |
| Jellyfish | QUIC / HTTP-3 |
| Clownfish | plain HTTP |
| Neon tetra | DNS |
| Seahorse (by the kelp) | mDNS / Bonjour / local discovery |
| Moray eel | SSH |
| Manta ray | Mail |
| Sea turtle | NTP |
| Octopus | VPN & tunnels (WireGuard, Tailscale, …) |
| Mackerel | other TCP |
| Squid | other UDP |
| Pufferfish | ICMP (reserved for a future packet-capture backend) |

The legend, totals, and "top talkers" HUD update every second from the same
data. Drag to orbit the camera; it sways gently when idle.

## Architecture

```
nettop (1 Hz CSV) → lib/nettop.mjs (parser) → lib/classify.mjs (ports→class)
   → lib/aggregate.mjs (per-flow rates, lifecycle, whale promotion)
   → server.mjs (static + SSE)  →  public/ (Three.js reef)
```

Notable honesty details:

- **Loopback is excluded**, otherwise the visualizer would see its own SSE
  stream and feed back into the scene.
- **QUIC flows are keyed by (process, remote endpoint)** rather than socket
  tuple — QUIC connection migration rotates sockets mid-transfer, and each
  flow tracks per-socket counters so rates survive rotation.
- First sample is baselined so long-lived connections don't stampede the
  reef at startup; a flow appearing later counts its full backlog as fresh.
- ICMP (ping) is invisible to `nettop`; the pufferfish waits for a future
  `tcpdump` backend (requires ChmodBPF or sudo).

## Develop

```bash
npm test           # node:test units for parser / classifier / aggregator
PORT=8000 npm start
```

`/api/state` returns the latest snapshot as JSON for debugging, and
`window.__reef` in the browser console exposes live population counts.
