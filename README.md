# Packet Reef 🪸

![A whale shark and schools of fish drifting through god rays — every creature is a live network flow](docs/hero.gif)

A live 3D underwater scene where the sea life **is** your Mac's network
traffic. Every creature maps 1:1 to a real network flow observed by macOS
`nettop` — no sudo, no kernel extensions, zero npm dependencies, zero CDN
calls at runtime (Three.js ships vendored in `public/vendor/`). Once the
page has loaded, it keeps working with Wi-Fi off.

## Requirements

- macOS (reads traffic via the built-in `nettop`; a cross-platform demo mode
  is planned)
- Node ≥ 20

## Install & run

```bash
npx packet-reef     # → installs nothing permanent, opens http://localhost:7333
```

or clone and run from source:

```bash
git clone https://github.com/paultaki/packet-reef.git
cd packet-reef
npm start           # → http://localhost:7333
```

First visit gets a short guided first dive — the camera calls out a couple
of real flows by name once live traffic arrives, then hands control back.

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
| Headphones / glasses / beanie / headset / controller | A recognized service riding that flow — Spotify/Apple Music/SoundCloud, YouTube/Netflix/Twitch/Disney+, GitHub, Zoom/Meet/Teams/FaceTime, Steam/PlayStation/Xbox/Epic |
| Darker water, bioluminescent glow | It's night where you are — the reef follows your local clock (dawn/day/dusk/night), cycle-able with 🌓 |
| Name tags say "Safari" not "com.apple.WebKit.Networking" | Every label is translated to plain language — raw process names stay one click away in the inspector |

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
| Pufferfish | ICMP — run `ping <host>` in any terminal and a courier crosses the tank |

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
| `P` or 📷 | **Photo card** — captures the clean WebGL frame (no HUD) as a captioned PNG download, any time, even mid-tour or while paused |
| `Space` | **Pause** the reef — traffic keeps recording in the background, nothing is lost |
| Drag the tide chart | **Rewind** — scrub the last 2 minutes; the whole HUD and scene rewind with you. Release at the live edge to resume. (The chart, and so rewind, is hidden on phone-width screens — 640px and below — where the controls collapse to compact sheets) |
| 🌓 in the status chip | Cycle the day/night look: auto (follows your clock) → day → night → back to auto |
| `C` or 🎬 | **Cinema tour** — letterboxed auto-touring camera with documentary title cards (wide drifts, whale-shark close-ups, species spotlights, coral-garden dollies). Also starts on its own after 90 s idle, screensaver-style; any input hands the camera back |
| 🔇 in the status chip | Underwater ambience + whale call on heavy transfers, panned to where the creature actually is (ElevenLabs-generated, ships in `public/audio/`) |

## Summon the pufferfish

```bash
ping 8.8.8.8        # a pufferfish enters and swims across the reef
```

nettop can't see ICMP and `/dev/bpf` needs root, but a running `ping` is a
*process* — the server watches `ps` (still zero privileges) and synthesizes
the flow from ping's own flags (default echo ≈ 84 bytes/s each way). The
courier always swims left → right, puffs up once per echo cadence with a
sonar ring, and lingers a few seconds after Ctrl-C to finish its crossing.
Reverse DNS still applies: ping `8.8.8.8` and the inspector says `dns.google`.
If ChmodBPF (Wireshark) is installed, a tcpdump sidecar measures real ICMP
bytes instead.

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
- **Three.js is vendored, not fetched.** `public/vendor/` carries the
  module build plus the OrbitControls/EffectComposer/UnrealBloomPass addons
  used by the scene — no import-map CDN, no build step, and the page still
  renders with the network off.

## Develop

```bash
npm test           # node:test units: parser, classifier, aggregator, ping
                   # watcher, plus the browser modules kept free of THREE and
                   # the DOM on purpose — timeline (rewind ring buffer),
                   # daynight (palette/crossfade math), format (rate display)
                   # — and the friendly process-name map
PORT=8000 npm start
```

`/api/state` returns the latest snapshot as JSON for debugging, and
`window.__reef` in the browser console exposes live population counts.

## License

MIT © Paul Takisaki — see [LICENSE](LICENSE).
