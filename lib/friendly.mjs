// Plain-language names for the process/helper names nettop reports. Every
// user-facing surface (top talkers, hover chip, inspector, whale tag,
// listener coral) shows friendlyName(proc); the raw name stays available as
// flow.procRaw for anyone who wants the technical detail. House rule: no
// jargon where users read — "Safari" not "com.apple.WebKit.Networking".
//
// macOS `nettop` truncates process names to roughly 15-20 characters, so
// "com.apple.WebKit.Networking" can arrive as "com.apple.WebKi" and
// "Superhuman Helper" as "Superhuman Help". Matching has to tolerate that
// truncation or half this map silently stops firing the moment a name is
// one character too long for its column. See friendlyName() below.
//
// Ordered rules:
//  1. Exact/regex/prefix map for names we're confident translating.
//  2. Generic fallback: strip common helper-process noise off the end,
//     including a *truncated* trailing fragment of that noise.
//  3. Otherwise pass the name through unchanged — dev tools (node, bun,
//     python, curl, ssh, ...) already ARE the plain name.

/**
 * @typedef {{ match: string|RegExp, name: string }} Rule
 * `match` as a string is the FULL canonical process name (as
 * `ps -axo comm=` reports it). friendlyName() below also accepts any
 * left-truncated prefix of that string (>= MIN_PREFIX_LEN chars) as a
 * match — that's what makes truncated nettop output resolve correctly,
 * and it lives once, here, rather than being re-implemented per rule.
 * `match` as a RegExp is tested as-is: write truncation-tolerant regexes
 * with a trailing `.*` INSIDE the optional group you need it for (see
 * Claude/Grok below), never trailing outside every group — an unbound `.*`
 * after the last `)?` matches anything appended to the fixed part (e.g.
 * "Codexy"), which is why Codex below is deliberately exact instead: it has
 * no free-text helper suffix worth tolerating, so the pattern ends right
 * after its own optional group.
 */

// Below this many characters, treating a short observed name as a prefix of
// a much longer rule target risks matching on coincidence rather than an
// actual truncation. 15 matches nettop's observed ~15-char truncation width,
// allowing "Microsoft " (10 chars) and shorter fragments to stay ambiguous
// and fall through instead of guessing.
const MIN_PREFIX_LEN = 15;

/** @type {Rule[]} */
const RULES = [
  // Safari's networking/GPU/history/search work happens in separate WebKit
  // and Safari.* XPC processes. Full canonical names first (so a short
  // truncated fragment like "com.apple.WebKi" still resolves via the
  // prefix check in friendlyName), then a catch-all regex for any
  // untruncated variant we haven't listed by name.
  { match: 'com.apple.WebKit.Networking', name: 'Safari' },
  { match: 'com.apple.WebKit.WebContent', name: 'Safari' },
  { match: 'com.apple.WebKit.WebContent.EnhancedSecurity', name: 'Safari' },
  { match: 'com.apple.WebKit.GPU', name: 'Safari' },
  { match: 'com.apple.Safari.SearchHelper', name: 'Safari' },
  { match: 'com.apple.Safari.SafeBrowsing.Service', name: 'Safari' },
  { match: 'com.apple.Safari.BrowserDataImportingService', name: 'Safari' },
  { match: 'com.apple.Safari.SandboxBroker', name: 'Safari' },
  { match: 'com.apple.Safari.History', name: 'Safari' },
  { match: /^com\.apple\.WebKit(\..+)?$/, name: 'Safari' },
  { match: /^com\.apple\.Safari(\..+)?$/, name: 'Safari' },

  // Chrome/Chromium split renderer/GPU/plugin work into helper processes.
  // Full-form variants are matched here; a heavily truncated fragment like
  // "Google Chrome H" strips to "Google Chrome" too — that base carries no
  // rule of its own to resolve through, but it's already exactly the name
  // this rule's `name` produces, and KNOWN_NAMES (below) is precisely what
  // confirms that, so the bare " H" survivor is trusted despite being
  // shorter than MIN_FRAGMENT_LEN would otherwise require.
  { match: /^Google Chrome Helper(\s*\((Renderer|GPU|Plugin)\))?$/, name: 'Google Chrome' },
  { match: /^Chromium Helper(\s*\((Renderer|GPU|Plugin)\))?$/, name: 'Chromium' },
  { match: 'Brave Browser Helper', name: 'Brave Browser' },
  { match: 'Microsoft Edge Helper', name: 'Microsoft Edge' },

  { match: 'mDNSResponder', name: 'Apple device discovery' },
  { match: 'apsd', name: 'Apple push notifications' },
  { match: 'nsurlsessiond', name: 'Apple system downloads' },
  { match: 'cloudd', name: 'iCloud' },
  // trustd validates certificates and revocation (OCSP/CRL) for the whole
  // system — nothing to do with iCloud sync, which is what "iCloud" told
  // people it was doing.
  { match: 'trustd', name: 'Apple certificate checks' },
  { match: 'rapportd', name: 'Apple device sharing' },
  { match: 'sharingd', name: 'Apple device sharing' },
  { match: 'identityservicesd', name: 'Apple messages sync' },
  { match: 'assistantd', name: 'Siri' },

  // The CLI's process is literally `claude` (or an absolute path ending in
  // it); the Mac desktop app reports `Claude` and `Claude Helper (...)`.
  // A loose /claude/i matched both and called the desktop app "Claude Code".
  { match: /^(.*\/)?claude$/, name: 'Claude Code' },
  { match: /^Claude( Helper.*)?$/, name: 'Claude' },
  // OpenAI's Codex agent, embedded in the ChatGPT desktop app, spawns
  // "Codex (Renderer)" / "Codex (Service)" helper processes alongside the
  // main "ChatGPT" process (already plain-English, no rule needed). The
  // trailing group is closed before end-of-string so a name that merely
  // starts with "Codex" (e.g. "Codexy") does NOT match — no unbound `.*`
  // sitting outside the optional group.
  { match: /^Codex(\s*\((Renderer|Service|GPU)\))?$/, name: 'Codex' },
  // The `codex` CLI (lowercase, like `claude`/`git`) reports its own comm
  // name verbatim — an exact rule, not a regex, since there's no helper
  // variant to tolerate.
  { match: 'codex', name: 'Codex' },
  { match: /^Grok( Bot)?( Helper.*)?$/i, name: 'Grok' },

  { match: /^(AppleTV|Apple TV)/i, name: 'Apple TV' },
  { match: /mediasharingd|Media Sharing/i, name: 'Apple TV' },

  { match: /^Spotify Helper$/, name: 'Spotify' },
  { match: 'com.docker.backend', name: 'Docker' },

  { match: 'Microsoft Outlook', name: 'Outlook' },
  // Teams spreads across several process names ("MSTeams" is the app's own
  // short comm name; the rest are WebView/module-host helpers) — list the
  // ones seen in practice rather than one regex, so truncated fragments of
  // each still resolve via the prefix check.
  { match: 'MSTeams', name: 'Teams' },
  { match: 'Microsoft Teams ModuleHost', name: 'Teams' },
  { match: 'Microsoft Teams WebView Helper (Renderer)', name: 'Teams' },
  { match: 'Microsoft Teams WebView Helper', name: 'Teams' },
  { match: 'Microsoft Teams WebView', name: 'Teams' },
  { match: 'Microsoft Word', name: 'Word' },
  { match: 'Microsoft Excel', name: 'Excel' },
  { match: 'Microsoft PowerPoint', name: 'PowerPoint' },
];

// Applied only when nothing above matched. Longest/most-specific first so a
// name like "Slack Helper (Renderer)" loses the whole noisy tail in one pass
// rather than a partial strip.
const FALLBACK_SUFFIXES = [
  ' Helper (Renderer)',
  ' Helper (GPU)',
  ' Helper (Plugin)',
  ' Helper (Service)',
  ' (Renderer)',
  ' (GPU)',
  ' (Service)',
  ' (Plugin)',
  ' Helper',
  '.app',
];

// nettop truncates process names to roughly this many characters; past that
// length a name that happens to end in something suffix-shaped is far more
// likely a coincidence than a cut-off helper tag, so we stop guessing.
const TRUNCATION_MAX_LEN = 20;
// Shortest partial-suffix fragment we'll strip *unconditionally* — below
// this, "AB H" -> "AB" or "Search H" -> "Search" is more likely a real name
// that happens to end in " H" than an actual truncated helper tag ("Search
// H" in particular could be a legitimate app). A fragment this short is
// only trusted when the resulting base is independently confirmed — either
// it resolves through the rule table (see stripTruncatedSuffix), which is
// what makes "Grok Bot H" -> "Grok Bot" -> "Grok" safe, or it's already
// exactly one of the friendly names those rules produce (KNOWN_NAMES
// below), which is what makes "Google Chrome H" -> "Google Chrome" safe —
// "Google Chrome" is itself a rule *target*, not something any rule maps
// *to* a further name, so resolveRules() alone can't confirm it.
const MIN_FRAGMENT_LEN = 4;
// Every plain name a rule can produce. Lets a short fragment strip be
// confirmed by "this base IS a known friendly name" as well as "this base
// RESOLVES to a known friendly name" — the two are different checks
// because rule targets (e.g. "Google Chrome") aren't themselves rule keys.
const KNOWN_NAMES = new Set(RULES.map((rule) => rule.name));
// Absolute floor for even attempting a fragment: the suffix's leading space
// plus at least one letter, so a bare trailing space never triggers a strip.
const MIN_FRAGMENT_SCAN_LEN = 2;
const MIN_BASE_LEN = 2;

/**
 * Runs `name` through the exact/prefix/regex rule table once. Shared by the
 * initial lookup and the single suffix-strip re-entry pass in
 * friendlyName(), and also used internally by stripTruncatedSuffix() to
 * confirm a short, otherwise-too-weak fragment strip actually lands on a
 * known name.
 * @param {string} name
 * @returns {string|null} the matched plain name, or null if nothing applies
 */
function resolveRules(name) {
  for (const rule of RULES) {
    if (typeof rule.match === 'string') {
      if (name === rule.match) return rule.name;
      // Truncation-aware: `name` matches if it's a left-truncated prefix of
      // the rule's full canonical name (nettop only ever *cuts off the
      // end* of a name, never the start).
      if (name.length >= MIN_PREFIX_LEN && rule.match.startsWith(name)) return rule.name;
    } else if (rule.match.test(name)) {
      return rule.name;
    }
  }
  return null;
}

/**
 * Best-effort match for a *truncated* helper suffix — e.g. "Superhuman
 * Help" for "Superhuman Helper", or "Grok Bot H" for "Grok Bot Helper
 * (Renderer)". Tries every FALLBACK_SUFFIXES entry's leading fragments
 * against the tail of `proc` and keeps the longest fragment that actually
 * matches (longest = most specific = least likely a coincidence). A
 * fragment shorter than MIN_FRAGMENT_LEN is accepted only when the base it
 * produces is independently confirmed — either resolveRules() maps it to a
 * name, or it's already exactly one of KNOWN_NAMES — otherwise it's too
 * weak a signal on its own and is skipped.
 * @param {string} proc
 * @returns {string|null} the base name with the fragment removed, or null
 */
function stripTruncatedSuffix(proc) {
  if (proc.length > TRUNCATION_MAX_LEN) return null;
  let bestFragLen = 0;
  let bestBase = null;
  for (const suffix of FALLBACK_SUFFIXES) {
    if (!suffix.startsWith(' ')) continue; // '.app' truncation isn't meaningful
    const maxK = Math.min(suffix.length, proc.length);
    for (let k = maxK; k >= MIN_FRAGMENT_SCAN_LEN; k--) {
      if (!proc.endsWith(suffix.slice(0, k))) continue;
      const base = proc.slice(0, proc.length - k).trimEnd();
      if (base.length < MIN_BASE_LEN) break;
      // Below the confidence floor, only trust the strip when the base is
      // independently confirmed: it resolves through the rule table, or it
      // already IS one of the names the rules produce.
      if (k < MIN_FRAGMENT_LEN && !resolveRules(base) && !KNOWN_NAMES.has(base)) break;
      if (k > bestFragLen) {
        bestFragLen = k;
        bestBase = base;
      }
      break; // longest usable fragment for this suffix found; move to the next
    }
  }
  return bestBase;
}

/**
 * @param {string|null|undefined} proc - raw process name from nettop
 * @returns {string} plain-English name, or the original if nothing applies
 */
export function friendlyName(proc) {
  if (!proc) return proc;
  const direct = resolveRules(proc);
  if (direct) return direct;

  for (const suffix of FALLBACK_SUFFIXES) {
    if (proc.endsWith(suffix)) {
      const base = proc.slice(0, -suffix.length);
      return resolveRules(base) ?? base;
    }
  }

  const stripped = stripTruncatedSuffix(proc);
  if (stripped) return resolveRules(stripped) ?? stripped;
  return proc;
}
