// Rate formatting — no THREE, no DOM, so node:test can import it directly
// rather than only exercising it through a browser. Same precedent as
// timeline.js and daynight.js, which live here (not in lib/) because
// server.mjs serves public/ as the web root and nothing outside it: the
// browser can't import lib/, and the path-traversal guard would refuse to
// serve it anyway.

/**
 * Network convention: the server reports BYTES per second, humans read bits.
 *
 * @param {number} bytesPerSec
 * @returns {string} e.g. "512 b/s", "8.0 kb/s", "1.2 Mb/s", "2.40 Gb/s"
 */
export function formatRate(bytesPerSec) {
  const bits = bytesPerSec * 8;
  if (bits < 1000) return `${Math.round(bits)} b/s`;
  if (bits < 1_000_000) return `${(bits / 1000).toFixed(bits < 10_000 ? 1 : 0)} kb/s`;
  if (bits < 1_000_000_000) return `${(bits / 1_000_000).toFixed(1)} Mb/s`;
  return `${(bits / 1_000_000_000).toFixed(2)} Gb/s`;
}
