// Plain-language names for the process/helper names nettop reports. Every
// user-facing surface (top talkers, hover chip, inspector, whale tag,
// listener coral) shows friendlyName(proc); the raw name stays available as
// flow.procRaw for anyone who wants the technical detail. House rule: no
// jargon where users read — "Safari" not "com.apple.WebKit.Networking".
//
// Ordered rules:
//  1. Exact/regex map for names we're confident translating.
//  2. Generic fallback: strip common helper-process noise off the end.
//  3. Otherwise pass the name through unchanged — dev tools (node, bun,
//     python, curl, ssh, ...) already ARE the plain name.

const RULES = [
  // Safari's networking/GPU work happens in separate WebKit processes.
  [/^com\.apple\.WebKit(\..+)?$/, 'Safari'],
  [/^com\.apple\.Safari(\..+)?$/, 'Safari'],
  // Chrome/Chromium split renderer/GPU/plugin work into helper processes.
  [/^Google Chrome Helper(\s*\((Renderer|GPU|Plugin)\))?$/, 'Google Chrome'],
  [/^Chromium Helper(\s*\((Renderer|GPU|Plugin)\))?$/, 'Chromium'],
  [/^mDNSResponder$/, 'Apple device discovery'],
  [/^apsd$/, 'Apple push notifications'],
  [/^nsurlsessiond$/, 'Apple system downloads'],
  [/^cloudd$/, 'iCloud'],
  // trustd validates certificates and revocation (OCSP/CRL) for the whole
  // system — nothing to do with iCloud sync, which is what "iCloud" told
  // people it was doing.
  [/^trustd$/, 'Apple certificate checks'],
  // The CLI's process is literally `claude` (or an absolute path ending in
  // it); the Mac desktop app reports `Claude` and `Claude Helper (...)`.
  // A loose /claude/i matched both and called the desktop app "Claude Code".
  [/^(.*\/)?claude$/, 'Claude Code'],
  [/^Claude( Helper.*)?$/, 'Claude'],
  [/^(AppleTV|Apple TV)/i, 'Apple TV'],
  [/mediasharingd|Media Sharing/i, 'Apple TV'],
  [/^Spotify Helper$/, 'Spotify'],
  [/^com\.docker\.backend$/, 'Docker'],
];

// Applied only when nothing above matched. Longest/most-specific first so a
// name like "Slack Helper (Renderer)" loses the whole noisy tail in one pass
// rather than a partial strip.
const FALLBACK_SUFFIXES = [' Helper (Renderer)', ' Helper (GPU)', ' (GPU)', ' Helper', '.app'];

/**
 * @param {string|null|undefined} proc - raw process name from nettop
 * @returns {string} plain-English name, or the original if nothing applies
 */
export function friendlyName(proc) {
  if (!proc) return proc;
  for (const [pattern, name] of RULES) {
    if (pattern.test(proc)) return name;
  }
  for (const suffix of FALLBACK_SUFFIXES) {
    if (proc.endsWith(suffix)) return proc.slice(0, -suffix.length);
  }
  return proc;
}
