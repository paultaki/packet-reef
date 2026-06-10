// Flow aggregator: turns per-sample cumulative connection counters into a
// live snapshot of flows, per-class rates, totals, and top processes.
//
// Lifecycle rules (the contract that keeps the reef truthful):
//  - First overall sample baselines every existing connection (delta 0) so
//    a machine with long-lived sockets doesn't open with a byte stampede.
//  - A connection first seen on a LATER sample is genuinely new; its
//    cumulative total all happened since the last sample, so it counts.
//  - Negative deltas (counter reset / socket reuse) re-baseline to 0.
//  - Flows absent from MISSING_LIMIT consecutive samples are closed.
//  - A flow sustaining > bigflowBps for BIG_STREAK samples is promoted to
//    class "bigflow" (the whale shark) until it slows down.

import { classify } from './classify.mjs';

const MISSING_LIMIT = 3;
const BIG_STREAK = 3;
const ACTIVE_WINDOW_MS = 10_000;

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
    this.firstSample = true;
    this.lastTs = null;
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

    for (const row of rows) {
      if (row.bytesIn == null && row.bytesOut == null) continue;
      if (excludeInterfaces.has(row.iface)) continue;

      const key = `${row.proc}|${row.key}`;
      seen.add(key);
      let flow = this.flows.get(key);

      if (!flow) {
        flow = {
          id: flowId(key),
          cls: classify(row.proto, row.remote.port, row.local.port, row.proc),
          proc: row.proc,
          remote: row.remote.addr === '*' ? null : `${row.remote.addr}:${row.remote.port ?? ''}`,
          prevIn: this.firstSample ? (row.bytesIn ?? 0) : 0,
          prevOut: this.firstSample ? (row.bytesOut ?? 0) : 0,
          inBps: 0,
          outBps: 0,
          lastActive: 0,
          missing: 0,
          bigStreak: 0,
        };
        this.flows.set(key, flow);
      }

      const curIn = row.bytesIn ?? flow.prevIn;
      const curOut = row.bytesOut ?? flow.prevOut;
      let dIn = curIn - flow.prevIn;
      let dOut = curOut - flow.prevOut;
      if (dIn < 0) dIn = 0;
      if (dOut < 0) dOut = 0;
      flow.prevIn = curIn;
      flow.prevOut = curOut;
      flow.inBps = dIn / elapsed;
      flow.outBps = dOut / elapsed;
      flow.missing = 0;
      if (dIn + dOut > 0) flow.lastActive = ts;

      const bps = flow.inBps + flow.outBps;
      flow.bigStreak = bps > bigflowBps ? flow.bigStreak + 1 : 0;
    }

    for (const [key, flow] of this.flows) {
      if (seen.has(key)) continue;
      flow.inBps = 0;
      flow.outBps = 0;
      flow.bigStreak = 0;
      if (++flow.missing >= MISSING_LIMIT) this.flows.delete(key);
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
      truncated: Math.max(0, active.length - maxFlows),
    };
  }
}
