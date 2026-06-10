// Flow aggregator: turns per-sample cumulative connection counters into a
// live snapshot of flows, per-class rates, totals, and top processes.
//
// Flow identity: TCP flows are keyed by (process, full socket tuple). UDP
// flows with a concrete remote are keyed by (process, remote endpoint) only,
// because QUIC connection migration rotates local sockets mid-transfer —
// the logical flow must survive that. Each flow therefore tracks per-socket
// cumulative counters and sums their deltas.
//
// Lifecycle rules (the contract that keeps the reef truthful):
//  - First overall sample baselines every existing socket (delta 0) so a
//    machine with long-lived connections doesn't open with a byte stampede.
//  - A socket first seen on a LATER sample is genuinely new; its cumulative
//    total all happened since the last sample, so it counts in full.
//  - Negative deltas (counter reset / socket reuse) re-baseline to 0.
//  - Flows absent from MISSING_LIMIT consecutive samples are closed.
//  - A flow sustaining > bigflowBps for BIG_STREAK samples — or instantly
//    exceeding 4x the threshold — is promoted to "bigflow" (whale shark).

import { classify } from './classify.mjs';

const MISSING_LIMIT = 3;
const BIG_STREAK = 3;
const INSTANT_BIG_FACTOR = 4;
const ACTIVE_WINDOW_MS = 10_000;
const SOCKET_MISSING_LIMIT = 2;

const DEFAULTS = {
  excludeInterfaces: new Set(['lo0']),
  bigflowBps: 1.5 * 1024 * 1024,
  maxFlows: 150,
  maxTopProcs: 5,
};

/** Stable short id for a flow key (djb2 → base36). */
export function flowId(key) {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export class Aggregator {
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.flows = new Map();
    this.listeners = new Map(); // sockets in Listen state → coral on the reef
    this.firstSample = true;
    this.lastTs = null;
  }

  /** Logical flow key — see header comment for the UDP/QUIC rationale. */
  static keyFor(row) {
    if (row.proto === 'udp' && row.remote.addr !== '*') {
      return `${row.proc}|udp${row.family}|${row.remote.addr}:${row.remote.port ?? ''}`;
    }
    return `${row.proc}|${row.key}`;
  }

  /**
   * Ingest one nettop sample.
   * @param {Array} rows - connection rows from createSampleParser
   * @param {number} ts - sample wall-clock ms
   * @returns snapshot for the SSE stream
   */
  ingest(rows, ts) {
    const { excludeInterfaces, bigflowBps } = this.opts;
    const elapsed = this.lastTs ? Math.max(0.25, (ts - this.lastTs) / 1000) : 1;
    const seen = new Set();
    const deltas = new Map(); // flowKey -> {dIn, dOut}

    for (const row of rows) {
      // Listening sockets aren't traffic, but they are part of the reef:
      // collected separately (even loopback — a local server still exists).
      if (row.state === 'Listen' && row.local.port != null) {
        this.listeners.set(`${row.proc}|${row.proto}|${row.local.port}`, {
          proc: row.proc, proto: row.proto, port: row.local.port, lastSeen: ts,
        });
        continue;
      }
      if (row.bytesIn == null && row.bytesOut == null) continue;
      if (excludeInterfaces.has(row.iface)) continue;

      const key = Aggregator.keyFor(row);
      seen.add(key);
      let flow = this.flows.get(key);
      if (!flow) {
        flow = {
          id: flowId(key),
          cls: classify(row.proto, row.remote.port, row.local.port, row.proc),
          proc: row.proc,
          remote: row.remote.addr === '*' ? null : `${row.remote.addr}:${row.remote.port ?? ''}`,
          // Wildcard UDP sockets keep their local port so lsof can later
          // reveal the real peer (QUIC sockets often look unconnected here).
          localPort: row.proto === 'udp' && row.remote.addr === '*' ? row.local.port : undefined,
          sockets: new Map(),
          inBps: 0,
          outBps: 0,
          lastActive: 0,
          missing: 0,
          bigStreak: 0,
        };
        this.flows.set(key, flow);
      }

      const curIn = row.bytesIn ?? 0;
      const curOut = row.bytesOut ?? 0;
      let sock = flow.sockets.get(row.key);
      if (!sock) {
        // New socket: on the very first sample everything is backlog from
        // before we started watching; afterwards it is genuinely fresh.
        sock = {
          prevIn: this.firstSample ? curIn : 0,
          prevOut: this.firstSample ? curOut : 0,
          missing: -1, // bumped to 0 in the retire pass below
        };
        flow.sockets.set(row.key, sock);
      }
      const d = deltas.get(key) ?? { dIn: 0, dOut: 0 };
      d.dIn += Math.max(0, curIn - sock.prevIn);
      d.dOut += Math.max(0, curOut - sock.prevOut);
      deltas.set(key, d);
      sock.prevIn = curIn;
      sock.prevOut = curOut;
      sock.missing = -1;
    }

    for (const [key, flow] of this.flows) {
      // Retire sockets that vanished (closed or rotated away).
      for (const [sockKey, sock] of flow.sockets) {
        if (++sock.missing > SOCKET_MISSING_LIMIT) flow.sockets.delete(sockKey);
      }

      if (!seen.has(key)) {
        flow.inBps = 0;
        flow.outBps = 0;
        flow.bigStreak = 0;
        if (++flow.missing >= MISSING_LIMIT) this.flows.delete(key);
        continue;
      }

      const d = deltas.get(key) ?? { dIn: 0, dOut: 0 };
      flow.inBps = d.dIn / elapsed;
      flow.outBps = d.dOut / elapsed;
      flow.missing = 0;
      if (d.dIn + d.dOut > 0) flow.lastActive = ts;

      const bps = flow.inBps + flow.outBps;
      if (bps > bigflowBps * INSTANT_BIG_FACTOR) {
        // Unambiguously heavy — promote without waiting out the streak.
        flow.bigStreak = Math.max(flow.bigStreak + 1, BIG_STREAK);
      } else {
        flow.bigStreak = bps > bigflowBps ? flow.bigStreak + 1 : 0;
      }
    }

    // Listeners that disappeared (server stopped) erode away.
    for (const [key, l] of this.listeners) {
      if (ts - l.lastSeen > 30_000) this.listeners.delete(key);
    }

    this.firstSample = false;
    this.lastTs = ts;
    return this.snapshot(ts);
  }

  snapshot(ts) {
    const { maxFlows, maxTopProcs } = this.opts;
    const classes = {};
    const procRates = new Map();
    const totals = { inBps: 0, outBps: 0, conns: 0 };
    const active = [];

    for (const flow of this.flows.values()) {
      totals.conns += 1;
      if (ts - flow.lastActive > ACTIVE_WINDOW_MS) continue;

      const cls = flow.bigStreak >= BIG_STREAK ? 'bigflow' : flow.cls;
      const bps = flow.inBps + flow.outBps;
      totals.inBps += flow.inBps;
      totals.outBps += flow.outBps;

      const c = (classes[cls] ??= { inBps: 0, outBps: 0, flows: 0 });
      c.inBps += flow.inBps;
      c.outBps += flow.outBps;
      c.flows += 1;

      procRates.set(flow.proc, (procRates.get(flow.proc) ?? 0) + bps);
      active.push({
        id: flow.id,
        cls,
        proc: flow.proc,
        remote: flow.remote,
        localPort: flow.localPort,
        inBps: Math.round(flow.inBps),
        outBps: Math.round(flow.outBps),
      });
    }

    active.sort((a, b) => (b.inBps + b.outBps) - (a.inBps + a.outBps));
    const top = [...procRates.entries()]
      .map(([proc, bps]) => ({ proc, bps: Math.round(bps) }))
      .sort((a, b) => b.bps - a.bps)
      .slice(0, maxTopProcs)
      .filter((p) => p.bps > 0);

    // One coral per (process, port) — collapse tcp4/tcp6 dual listeners.
    const coral = new Map();
    for (const l of this.listeners.values()) {
      coral.set(`${l.proc}|${l.port}`, { proc: l.proc, port: l.port });
    }

    return {
      ts,
      totals: {
        inBps: Math.round(totals.inBps),
        outBps: Math.round(totals.outBps),
        conns: totals.conns,
      },
      classes,
      top,
      flows: active.slice(0, maxFlows),
      listeners: [...coral.values()].sort((a, b) => a.port - b.port).slice(0, 36),
      truncated: Math.max(0, active.length - maxFlows),
    };
  }
}
