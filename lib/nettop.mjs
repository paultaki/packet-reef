// Stream parser for nettop CSV logging output
// (columns: time,interface,state,bytes_in,bytes_out).
//
// nettop emits one CSV block per sample. Each sample starts with a header
// line ("time,,interface,..."), then alternates process rows and the
// connection rows belonging to that process:
//
//   time,,interface,state,bytes_in,bytes_out,
//   07:36:57.909059,launchd.1,,,0,0,
//   07:36:57.899495,tcp4 127.0.0.1:8021<->*:*,lo0,Listen,,,
//   07:36:57.903119,tcp4 192.168.50.187:52656<->17.57.144.183:5223,en0,Established,7441009,2083959,
//
// Byte counters are cumulative since the socket opened (the aggregator
// diffs them). IPv4 endpoints use "addr:port"; IPv6 uses "addr.port"
// (the address itself contains ":" and may carry a "%scope" suffix).

const CONN_RE = /^(tcp|udp)([46]) (.+)$/;
const PROC_RE = /^(.+)\.(\d+)$/;

/** Parse "addr:port" / "addr.port" / wildcard endpoint forms. */
export function parseEndpoint(raw, family) {
  if (raw === '*:*' || raw === '*.*') return { addr: '*', port: null };
  const sep = family === 6 ? '.' : ':';
  const i = raw.lastIndexOf(sep);
  if (i === -1) return { addr: raw, port: null };
  const addr = raw.slice(0, i);
  const port = Number.parseInt(raw.slice(i + 1), 10);
  return { addr, port: Number.isFinite(port) ? port : null };
}

/**
 * Parse one CSV line into a tagged record.
 * @returns {{type:'header'|'proc'|'conn'|'junk', ...}}
 */
export function parseLine(line) {
  if (line.startsWith('time,')) return { type: 'header' };
  const parts = line.split(',');
  if (parts.length < 7) return { type: 'junk' };

  // Process names may themselves contain commas; field positions are
  // anchored from the end of the row (which always ends with ",").
  const n = parts.length;
  const name = parts.slice(1, n - 5).join(',');
  const iface = parts[n - 5];
  const state = parts[n - 4];
  const bytesIn = parts[n - 3] === '' ? null : Number(parts[n - 3]);
  const bytesOut = parts[n - 2] === '' ? null : Number(parts[n - 2]);

  const conn = name.match(CONN_RE);
  if (conn) {
    const family = Number(conn[2]);
    const tuple = conn[3];
    const arrow = tuple.indexOf('<->');
    if (arrow === -1) return { type: 'junk' };
    return {
      type: 'conn',
      proto: conn[1],
      family,
      local: parseEndpoint(tuple.slice(0, arrow), family),
      remote: parseEndpoint(tuple.slice(arrow + 3), family),
      iface,
      state,
      bytesIn,
      bytesOut,
      key: name,
    };
  }

  const proc = name.match(PROC_RE);
  // nettop pads some process names with trailing spaces; trim for clean keys.
  if (proc) return { type: 'proc', proc: proc[1].trim(), pid: Number(proc[2]) };
  return { type: 'junk' };
}

/**
 * Incremental parser. Feed raw stdout chunks; emits one array of connection
 * rows (each annotated with its owning process) per completed sample.
 */
export function createSampleParser(onSample) {
  let buffer = '';
  let rows = [];
  let current = { proc: 'unknown', pid: 0 };
  let sawHeader = false;

  function takeLine(line) {
    const rec = parseLine(line.trimEnd());
    if (rec.type === 'header') {
      if (sawHeader && rows.length) onSample(rows);
      rows = [];
      sawHeader = true;
      return;
    }
    if (rec.type === 'proc') {
      current = { proc: rec.proc, pid: rec.pid };
      return;
    }
    if (rec.type === 'conn') {
      rows.push({ ...rec, proc: current.proc, pid: current.pid });
    }
  }

  return {
    feed(chunk) {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        takeLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    },
    /** Flush the trailing sample (used on stream end and in tests). */
    flush() {
      if (rows.length) onSample(rows);
      rows = [];
    },
  };
}
