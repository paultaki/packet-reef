// Optional ICMP capture (the pufferfish). nettop cannot see ICMP, so when
// /dev/bpf is readable (ChmodBPF installed) the server also runs a tiny
// tcpdump filtered to icmp/icmp6 and merges pings into the snapshot.
// Pure parsing/tracking lives here so it is unit-testable without tcpdump.

import { flowId } from './aggregate.mjs';

// e.g. "12:34:56.789 IP 192.168.50.187 > 8.8.8.8: ICMP echo request, id 7, seq 1, length 64"
const LINE_RE = /^\S+ IP6? (\S+) > ([^:]+): ICMP6?[ ,]+(.*)$/;
const LEN_RE = /length (\d+)/;
const IP_HEADER_BYTES = 28; // approximate L3 overhead per packet

export function parseIcmpLine(line) {
  const m = line.match(LINE_RE);
  if (!m) return null;
  const detail = m[3];
  const len = detail.match(LEN_RE);
  return {
    src: m[1],
    dst: m[2],
    kind: /echo request/.test(detail) ? 'request'
      : /echo reply/.test(detail) ? 'reply'
      : 'other',
    bytes: (len ? Number(len[1]) : 0) + IP_HEADER_BYTES,
  };
}

const WINDOW_MS = 10_000;

export class IcmpTracker {
  constructor() {
    this.pairs = new Map();
  }

  note(pkt, ts) {
    if (!pkt) return;
    const key = [pkt.src, pkt.dst].sort().join('~');
    let e = this.pairs.get(key);
    if (!e) {
      // The first packet of a pair is usually our outbound request, so the
      // far end is its destination.
      e = { remote: pkt.dst, reqBytes: 0, repBytes: 0, lastSeen: 0 };
      this.pairs.set(key, e);
    }
    if (pkt.kind === 'reply') e.repBytes += pkt.bytes;
    else e.reqBytes += pkt.bytes;
    e.lastSeen = ts;
  }

  /** Flows for the current snapshot; per-window byte counters reset. */
  drain(ts, elapsedSec = 1) {
    const flows = [];
    for (const [key, e] of this.pairs) {
      if (ts - e.lastSeen > WINDOW_MS) {
        this.pairs.delete(key);
        continue;
      }
      flows.push({
        id: flowId(`icmp|${key}`),
        cls: 'icmp',
        proc: 'ping',
        remote: e.remote,
        inBps: Math.round(e.repBytes / elapsedSec),
        outBps: Math.round(e.reqBytes / elapsedSec),
      });
      e.reqBytes = 0;
      e.repBytes = 0;
    }
    return flows;
  }
}

/** Merge ICMP pseudo-flows into a nettop snapshot, keeping totals honest. */
export function mergeIcmp(snapshot, icmpFlows) {
  if (!icmpFlows.length) return snapshot;
  const classes = { ...snapshot.classes };
  let inBps = 0, outBps = 0;
  for (const f of icmpFlows) {
    inBps += f.inBps;
    outBps += f.outBps;
  }
  classes.icmp = {
    inBps, outBps, flows: icmpFlows.length,
  };
  return {
    ...snapshot,
    classes,
    flows: [...snapshot.flows, ...icmpFlows],
    totals: {
      ...snapshot.totals,
      inBps: snapshot.totals.inBps + inBps,
      outBps: snapshot.totals.outBps + outBps,
      conns: snapshot.totals.conns + icmpFlows.length,
    },
  };
}
