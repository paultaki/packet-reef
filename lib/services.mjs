// Service identification from remote hostnames. TLS hides the content of a
// flow, but the far end's DNS identity is public: video CDNs keep reverse
// records (googlevideo.com = YouTube, nflxvideo.net = Netflix), so a heavy
// Chrome flow can be attributed to the actual service — no MITM, no packet
// inspection, just naming the server we are already talking to.
//
// Order matters: specific patterns before generic infrastructure.

import { friendlyName } from './friendly.mjs';

const SERVICES = [
  [/googlevideo\.com$/, 'YouTube'],
  [/(^|\.)youtube\.com$|ytimg\.com$/, 'YouTube'],
  [/nflxvideo\.net$|nflxso\.net$|netflix\.com$/, 'Netflix'],
  [/ttvnw\.net$|twitch\.tv$/, 'Twitch'],
  [/tiktokcdn|tiktokv\./, 'TikTok'],
  [/fbcdn\.net$|facebook\.com$/, 'Facebook'],
  [/cdninstagram\.com$|instagram\.com$/, 'Instagram'],
  [/scdn\.co$|spotify\.com$|audio-ak\./, 'Spotify'],
  [/steamcontent\.com$|steampowered|steamstatic/, 'Steam'],
  [/epicgames\.com$|unrealengine/, 'Epic Games'],
  [/riotcdn|riotgames/, 'Riot Games'],
  [/discord\.gg$|discord(app)?\.(com|net)$/, 'Discord'],
  [/slack(-edge|-msgs)?\.com$/, 'Slack'],
  [/zoom\.us$/, 'Zoom'],
  [/anthropic\.com$|claude\.ai$/, 'Anthropic'],
  [/openai\.com$|chatgpt\.com$|oaistatic/, 'OpenAI'],
  [/github\.com$|githubusercontent\.com$/, 'GitHub'],
  [/dropbox(usercontent)?\.com$/, 'Dropbox'],
  [/icloud(-content)?\.com$|aaplimg\.com$|(^|\.)apple\.com$|mzstatic/, 'Apple / iCloud'],
  [/windowsupdate\.com$|microsoft\.com$|azureedge|azurefd|office\.(com|net)$|teams\./, 'Microsoft'],
  [/ts\.net$|tailscale\.com$/, 'Tailscale'],
  [/1e100\.net$|(^|\.)google(apis|usercontent)?\.com$|gstatic\.com$|ggpht\.com$/, 'Google'],
  [/speed\.cloudflare\.com$/, 'Cloudflare speed test'],
  // Ookla speedtest.net servers are typically ISP-hosted and PTR as
  // "<isp-or-city>.speedtest.<domain>" — generic enough to catch without a
  // per-ISP list.
  [/speedtest\.net$|\.speedtest\./, 'Speed test'],
  [/cloudfront\.net$|amazonaws\.com$/, 'AWS / CloudFront'],
  [/akamai(technologies|edge|hd)?\.(com|net)$/, 'Akamai CDN'],
  [/fastly(\.net|lb\.net)$/, 'Fastly CDN'],
  [/cloudflare(\.com|\.net)$/, 'Cloudflare'],
];

/**
 * @param {string|null} host - hostname (no port), case-insensitive
 * @returns {string|null} friendly service label, or null if unknown
 */
export function serviceFor(host) {
  if (!host) return null;
  const h = host.toLowerCase();
  for (const [re, label] of SERVICES) {
    if (re.test(h)) return label;
  }
  return null;
}

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Split our "addr:port" remote format (IPv6 addresses contain colons). */
export function splitRemote(remote) {
  if (!remote) return { host: null, port: null };
  const i = remote.lastIndexOf(':');
  if (i === -1) return { host: remote, port: null };
  return { host: remote.slice(0, i), port: remote.slice(i + 1) };
}

export function isIpLiteral(host) {
  return IPV4_RE.test(host) || host.includes(':');
}

/**
 * Annotate snapshot flows with a `service` label, upgrading numeric remotes
 * to reverse-resolved hostnames when the cache knows them. Wildcard UDP
 * flows borrow their peer from lsof (matched by local port).
 * @param {object} snapshot
 * @param {{lookup(ip: string): string|null}} reverseCache
 * @param {Map<number, string>} [udpPeers] - local port -> "peer:port"
 */
export function enrichSnapshot(snapshot, reverseCache, udpPeers) {
  for (const flow of snapshot.flows) {
    if (flow.proc != null) {
      flow.procRaw = flow.proc;
      flow.proc = friendlyName(flow.proc);
    }
    if (!flow.remote && flow.localPort != null && udpPeers?.has(flow.localPort)) {
      flow.remote = udpPeers.get(flow.localPort);
    }
    const { host, port } = splitRemote(flow.remote);
    if (!host) continue;
    let name = host;
    if (isIpLiteral(host)) {
      const resolved = reverseCache.lookup(host);
      if (resolved) {
        name = resolved;
        flow.remote = port ? `${resolved}:${port}` : resolved;
      }
    }
    const service = serviceFor(name);
    if (service) flow.service = service;
  }

  // snapshot.top is built by the Aggregator from RAW proc names, before
  // friendliness is applied above — so "Google Chrome Helper" and "Google
  // Chrome Helper (GPU)" arrive as two separate rows. Re-aggregate by
  // friendly name so helper variants collapse into one row (the whole point
  // of this pass). Known limitation: top is already truncated to maxTopProcs
  // by the time it gets here, so a variant that fell just below the cutoff
  // before merging can't be recovered — acceptable for the top-5 use case,
  // where heavy-hitter variants of the same app are almost always both in.
  if (Array.isArray(snapshot.top)) {
    const merged = new Map();
    for (const { proc, bps } of snapshot.top) {
      const friendly = friendlyName(proc);
      merged.set(friendly, (merged.get(friendly) ?? 0) + bps);
    }
    snapshot.top = [...merged.entries()]
      .map(([proc, bps]) => ({ proc, bps }))
      .sort((a, b) => b.bps - a.bps);
  }

  if (Array.isArray(snapshot.listeners)) {
    for (const listener of snapshot.listeners) {
      if (listener.proc != null) listener.proc = friendlyName(listener.proc);
    }
  }

  return snapshot;
}
