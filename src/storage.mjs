export const CAP = 200;
export const UNREAD_CAP = 100;
export const STATE_VERSION = 2;

const LISTS = {
  seen: [CAP, "first"],
  opened: [CAP, "first"],
  archived: [CAP, "first"],
  skipped: [CAP, "first"],
  history: [CAP, "first"],
  rules: [CAP, "first"],
  confirmed: [CAP, "first"],
  triage: [CAP, "first"],
  unread: [UNREAD_CAP, "first"],
  splits: [CAP, "last"],
  fold: [CAP, "last"],
  pins: [CAP, "last"],
};

export function migrateState(state) {
  const patch = {};
  const trimmed = [];
  for (const [key, [cap, keep]] of Object.entries(LISTS)) {
    const list = state[key];
    if (Array.isArray(list) && list.length > cap) {
      patch[key] = keep === "first" ? list.slice(0, cap) : list.slice(-cap);
      trimmed.push(key);
    }
  }
  if (state.stateVersion === STATE_VERSION && !trimmed.length) return null;
  patch.stateVersion = STATE_VERSION;
  return { patch, trimmed };
}
