// nettop reports many QUIC sockets as wildcard ("*:*") even when they are
// connect()ed. lsof reveals the actual peer for those same sockets, keyed
// by local port — letting heavy "mystery" UDP flows be identified.

// Matches both forms:
//   UDP 192.168.50.187:55555->142.250.1.1:443
//   UDP [2600:...:b426]:51008->[2607:f8b0:400e:c0a::88]:443
const PEER_RE = /UDP (?:\[([^\]]+)\]|(\S+?)):(\d+)->(?:\[([^\]]+)\]|([^\s:]+)):(\d+)/;

/**
 * @param {string} output - raw `lsof -nP -i udp` output
 * @returns {Map<number, string>} local port -> "peerHost:peerPort"
 */
export function parseLsofUdp(output) {
  const peers = new Map();
  for (const line of output.split('\n')) {
    const m = line.match(PEER_RE);
    if (!m) continue;
    const localPort = Number(m[3]);
    const peerHost = m[4] ?? m[5];
    peers.set(localPort, `${peerHost}:${m[6]}`);
  }
  return peers;
}
