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
| Coral on the sea floor | A real **listening port** (your servers are the reef — LM Studio, Docker, dev servers…) |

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

The legend, totals, "top talkers", and the 2-minute tide chart update every
second from the same data. Drag to orbit; the camera sways gently when idle.

## Controls

| Action | Result |
|---|---|
| Hover a creature | Identity chip (species + owning app) |
| **Click a creature** | Inspector card: app, remote host, live rate sparkline — camera follows |
| Click open water / `Esc` | Release the camera |
| Hover a legend row | Spotlight that species (everything else fades) |
| Click legend rows | Solo one or more species (click again to clear) |
| `H` | Photo mode (hides the HUD) |
| 🔇 in the status chip | Underwater ambience + whale call on heavy transfers (ElevenLabs-generated, ships in `public/audio/`) |

## Performance

Bloom + filmic grading render through an `EffectComposer` with an FPS
watchdog: if the reef drops below ~40 fps it sheds bloom first, then extra
pixels — the status chip shows `· eco`. Rendering pauses entirely while the
tab is hidden. On phones the HUD collapses to compact sheets and the page
installs as a PWA.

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
- **Service identification:** flows are labeled (YouTube, Netflix, Twitch,
  GitHub, Tailscale, …) by reverse-DNS of the remote endpoint — video CDNs
  publish PTR records (`googlevideo.com`, `nflxvideo.net`), so a whale shark
  can read "Google Chrome · YouTube". An `lsof` poller recovers peers for
  QUIC sockets nettop shows as wildcard. Limits, honestly: CDNs without PTR
  records (Cloudflare/Fastly fronting) stay unlabeled, and Chrome sometimes
  streams over *unconnected* UDP sockets whose peer only exists inside the
  packets — identifying those needs the ChmodBPF/tcpdump path below.
- ICMP (ping) is invisible to `nettop`. If `/dev/bpf` is readable (install
  Wireshark's **ChmodBPF** once), the server automatically runs a tiny
  `tcpdump` sidecar filtered to `icmp or icmp6` and pufferfish appear when
  anything pings. Without it the pufferfish simply waits — no sudo, ever.

## Develop

```bash
npm test           # node:test units for parser / classifier / aggregator
PORT=8000 npm start
```

`/api/state` returns the latest snapshot as JSON for debugging, and
`window.__reef` in the browser console exposes live population counts.
