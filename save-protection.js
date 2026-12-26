'use strict';

// Legacy clients have no stable character ID. Names are used only as a
// conservative regression check, never as authorization.
function roster(data) {
  if (!data || typeof data !== 'object') return [];
  return Array.isArray(data.characters) ? data.characters : [data];
}
function conflict(reason) {
  const error = new Error(reason);
  error.code = 'SAVE_CONFLICT';
  throw error;
}
function assertSafeWrite(previous, incoming, expectedUpdatedAt) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    conflict('Invalid character save');
  }
  if (expectedUpdatedAt === undefined ||
      expectedUpdatedAt !== (previous ? Number(previous.updatedAt) : null)) {
    conflict('The cloud save changed; sign in again before saving');
  }
  if (!previous) return;
  if (Array.isArray(previous.data?.characters) && !Array.isArray(incoming.characters)) {
    conflict('A flat save cannot replace a character roster');
  }
  const old = roster(previous.data);
  const next = roster(incoming);
  for (const current of next) {
    if (!current || typeof current.name !== 'string' || !current.name.trim()) continue;
    const matches = old.filter(item => item && item.name === current.name);
    const level = Number(current.lv);
    for (const before of matches) {
      const oldLevel = Number(before.lv);
      if (Number.isFinite(oldLevel) && oldLevel > 0 &&
          (!Number.isFinite(level) || level < oldLevel)) {
        conflict('Character level regression rejected');
      }
    }
  }
}
module.exports = { assertSafeWrite };
