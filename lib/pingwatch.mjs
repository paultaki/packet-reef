// Ping detection without packet capture. /dev/bpf is root-only on stock
// macOS, so tcpdump can't see ICMP — but a terminal `ping` is a *process*,
// and `ps` sees processes with zero privileges. While `ping <host>` is
// alive anywhere on the machine we synthesize an ICMP flow for its target.
// Rates are estimated from ping's own flags (default echo: 56-byte payload
// + 8 ICMP + 20 IP = 84 bytes each way, one packet per second) — not
// measured on the wire, but exactly what ping says it is sending.

import { flowId } from './aggregate.mjs';

const HEADER_BYTES = 28; // 8 ICMP + 20 IP
const DEFAULT_PAYLOAD = 56;
const MIN_INTERVAL_S = 0.1; // flood-ish rates need sudo anyway
const LINGER_MS = 6000; // keep the creature swimming briefly after Ctrl-C

// macOS ping/ping6 flags that consume a following value.
const VALUE_FLAGS = new Set([
  '-b', '-B', '-c', '-G', '-g', '-h', '-i', '-k', '-K', '-l', '-M', '-m',
  '-N', '-P', '-p', '-S', '-s', '-t', '-T', '-W', '-z', '-I',
]);

const basename = (path) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Parse `ps -axo pid=,command=` output into live ping invocations.
 * @param {string} output
 * @returns {Array<{pid: number, target: string, payload: number, intervalSec: number}>}
 */
export function parsePsPings(output) {
  const pings = [];
  for (const line of output.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\S+)(.*)$/);
    if (!m) continue;
    const cmd = basename(m[2]);
    if (cmd !== 'ping' && cmd !== 'ping6') continue;

    const args = m[3].trim().split(/\s+/).filter(Boolean);
    let target = null;
    let payload = DEFAULT_PAYLOAD;
    let intervalSec = 1;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg.startsWith('-')) {
        const flag = arg.slice(0, 2);
        // Value either attached (-s120) or in the next arg (-s 120).
        const attached = arg.length > 2 ? arg.slice(2) : null;
        const value = attached ?? (VALUE_FLAGS.has(flag) ? args[++i] : null);
        if (flag === '-s' && Number(value) > 0) payload = Number(value);
        if (flag === '-i' && Number(value) > 0) intervalSec = Number(value);
        continue;
      }
      target = arg; // last non-flag argument is the host
    }
    if (!target) continue;
    pings.push({
      pid: Number(m[1]),
      target,
      payload,
      intervalSec: Math.max(MIN_INTERVAL_S, intervalSec),
    });
  }
  return pings;
}

/**
 * Tracks live ping processes and emits ICMP pseudo-flows compatible with
 * mergeIcmp(). One flow per target host; concurrent pings to the same
 * host sum. After a ping exits, its flow lingers at 0 b/s for LINGER_MS
 * so the pufferfish can finish its swim instead of vanishing mid-tank.
 */
export class PingWatcher {
  constructor() {
    this.targets = new Map(); // target -> { bps, lastSeen }
  }

  /** @param {ReturnType<typeof parsePsPings>} pings @param {number} ts */
  update(pings, ts) {
    const current = new Map();
    for (const p of pings) {
      const bps = Math.round((p.payload + HEADER_BYTES) / p.intervalSec);
      current.set(p.target, (current.get(p.target) ?? 0) + bps);
    }
    for (const [target, bps] of current) {
      this.targets.set(target, { bps, lastSeen: ts });
    }
    for (const [target, e] of this.targets) {
      if (!current.has(target)) e.bps = 0; // exited: rates stop immediately
      if (ts - e.lastSeen > LINGER_MS) this.targets.delete(target);
    }
  }

  /** ICMP pseudo-flows for the current snapshot. */
  flows() {
    return [...this.targets].map(([target, e]) => ({
      id: flowId(`icmp|ping|${target}`),
      cls: 'icmp',
      proc: 'ping',
      remote: target,
      inBps: e.bps, // echo replies mirror requests
      outBps: e.bps,
    }));
  }
}
