// Dependency-free ring buffer for the last N SSE snapshots — no THREE, no
// DOM, so it's importable directly by node:test as well as the browser.
// Backs the 2-minute rewind scrubber (app.js + hud.js).

/**
 * @param {{ capacity: number }} opts
 * @returns {{ push(snap: unknown): void, at(i: number): unknown, length: number, live: boolean }}
 */
export function createTimeline({ capacity }) {
  const buf = new Array(capacity);
  let count = 0; // how many slots are filled, capped at capacity
  let head = 0; // index just past the most recently written slot

  function push(snap) {
    buf[head] = snap;
    head = (head + 1) % capacity;
    if (count < capacity) count++;
  }

  // i=0 is the oldest retained snapshot, i=length-1 is the newest.
  function at(i) {
    if (count === 0) return undefined;
    const clamped = Math.max(0, Math.min(count - 1, i));
    const oldest = (head - count + capacity) % capacity;
    return buf[(oldest + clamped) % capacity];
  }

  return {
    push,
    at,
    get length() { return count; },
    // Trivial by design: the playhead (whether the caller is viewing the
    // newest snapshot or scrubbed to an older one) is app.js's state, not
    // the buffer's — this always reports true since the buffer itself has
    // no notion of a "current" position, only storage. Documented per the
    // task-9 brief rather than tested, since the brief's tests don't cover it.
    get live() { return true; },
  };
}
