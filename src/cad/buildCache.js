// Remembers results between 3D builds, so an edit only redoes the work for what changed.
//
//   memo(key, make, keep)  the remembered value for `key`, or make()'s (an error is remembered
//                          too, and thrown again: a fillet that can't be made isn't retried).
//   intern(text)           a short id for a long text, for use inside other keys.
//   endBuild()             call after each build: drops what the last `keep` builds didn't use.
//
// Values are shared between builds: never change one, and copy arrays before transferring them.
const KEEP = 10; // builds (long enough for undo and redo to find earlier results)

export function createMemo() {
  const entries = new Map(); // key -> { value | error, used, keep }
  let build = 0;
  let seq = 0;

  function memo(key, make, keep = KEEP) {
    let e = entries.get(key);
    if (!e) {
      try { e = { value: make() }; } catch (error) { e = { error, failed: true }; }
      e.keep = keep;
      entries.set(key, e);
    }
    e.used = build;
    if (e.failed) throw e.error;
    return e.value;
  }

  function endBuild() {
    for (const [key, e] of entries) {
      if (build - e.used < e.keep) continue;
      entries.delete(key);
      dispose(e.value);
    }
    build++;
  }

  return { memo, intern: (text) => memo(`#${text}`, () => ++seq), endBuild };
}

// CAD solids live in the engine's own memory, which JavaScript doesn't clean up by itself.
function dispose(v) {
  if (Array.isArray(v)) { if (v[0]?.solid) v.forEach(dispose); return; }
  const solid = v?.solid;
  if (typeof solid?.delete === 'function') solid.delete();
}

// A number for an object that stays the same for as long as the object does. Point lists in the
// design are replaced, never changed in place, so the number stands for their contents.
export function createIds() {
  const ids = new WeakMap();
  let next = 1;
  return (obj) => {
    let id = ids.get(obj);
    if (!id) ids.set(obj, id = next++);
    return id;
  };
}
