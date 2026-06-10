// Traffic classification: map a flow's protocol + ports to a traffic class.
// Classes are the contract between capture (server) and species (frontend).

export const CLASS_INFO = Object.freeze({
  https:    { label: 'HTTPS',           creature: 'Reef tang' },
  quic:     { label: 'QUIC / HTTP3',    creature: 'Jellyfish' },
  http:     { label: 'HTTP',            creature: 'Clownfish' },
  dns:      { label: 'DNS',             creature: 'Neon tetra' },
  local:    { label: 'Local discovery', creature: 'Seahorse' },
  ssh:      { label: 'SSH',             creature: 'Moray eel' },
  mail:     { label: 'Mail',            creature: 'Manta ray' },
  ntp:      { label: 'NTP',             creature: 'Sea turtle' },
  vpn:      { label: 'VPN / Tunnel',    creature: 'Octopus' },
  icmp:     { label: 'ICMP',            creature: 'Pufferfish' },
  bigflow:  { label: 'Heavy transfer',  creature: 'Whale shark' },
  tcpOther: { label: 'Other TCP',       creature: 'Mackerel' },
  udpOther: { label: 'Other UDP',       creature: 'Squid' },
});

const TCP_PORTS = new Map([
  [443, 'https'], [8443, 'https'],
  [80, 'http'], [8080, 'http'],
  [53, 'dns'], [853, 'dns'],
  [22, 'ssh'],
  [25, 'mail'], [110, 'mail'], [143, 'mail'],
  [465, 'mail'], [587, 'mail'], [993, 'mail'], [995, 'mail'],
  [1194, 'vpn'],
]);

const UDP_PORTS = new Map([
  [443, 'quic'],
  [53, 'dns'], [853, 'dns'],
  [123, 'ntp'],
  [5353, 'local'], [1900, 'local'], [5355, 'local'],
  [137, 'local'], [138, 'local'], [67, 'local'], [68, 'local'],
  [500, 'vpn'], [4500, 'vpn'], [51820, 'vpn'], [1194, 'vpn'],
]);

// VPNs that use dynamic ports (Tailscale et al.) are only identifiable by
// the owning process; this beats classifying their tunnel chatter as "other".
const VPN_PROC_RE = /tailscale|wireguard|openvpn|zerotier|tunnelblick|nordvpn|mullvad/i;

/**
 * Classify a flow.
 * @param {'tcp'|'udp'} proto
 * @param {number|null} remotePort - null for unconnected/wildcard sockets
 * @param {number|null} localPort
 * @param {string} [proc] - owning process name, used as a secondary signal
 * @returns {string} class id from CLASS_INFO
 */
export function classify(proto, remotePort, localPort, proc) {
  if (proc && VPN_PROC_RE.test(proc)) return 'vpn';
  const table = proto === 'udp' ? UDP_PORTS : TCP_PORTS;
  if (remotePort != null && table.has(remotePort)) return table.get(remotePort);
  // Unconnected UDP sockets (and listeners that carry traffic) only reveal
  // their local port, so fall back to it when it is a well-known service.
  if (remotePort == null && localPort != null && table.has(localPort)) {
    return table.get(localPort);
  }
  return proto === 'udp' ? 'udpOther' : 'tcpOther';
}
