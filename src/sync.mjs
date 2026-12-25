const QUERIES = { lanes: "bot.lanes", board: "bot.board", status: "bot.status" };
const KEYS = Object.keys(QUERIES);
const EVENTS = {
  "ask-user": ["lanes"],
  "ask-resolved": ["lanes", "board"],
  "turn-start": ["lanes"],
  "turn-done": ["lanes", "board"],
  "task-update": ["lanes"],
};
const EVERY = { lanes: 500, board: 5000, notes: 2000, status: 5000 };
const BACKOFF = 4;
const coordinators = new Map();
let mountIds = 0;

function coordinator(workspace) {
  const mounts = new Map();
  const reads = Object.fromEntries(
    KEYS.map((key) => [
      key,
      {
        data: undefined,
        text: undefined,
        error: null,
        at: 0,
        started: 0,
        took: [],
        running: false,
        again: false,
        held: false,
      },
    ]),
  );
  const timers = {};
  let leader = null;
  let unsubscribe = [];
  const notify = () => mounts.forEach((m) => m.changed());
  const every = (key) =>
    key === "board"
      ? [...mounts.values()].some((m) => m.visible && m.boardNotes)
        ? EVERY.notes
        : EVERY.board
      : EVERY[key];
  function stop(key) {
    clearTimeout(timers[key]);
    timers[key] = undefined;
  }
  function schedule(key) {
    stop(key);
    if (!leader) return;
    const r = reads[key];
    const took = r.took.length ? Math.min(...r.took) : 0;
    const wait = Math.max(every(key), BACKOFF * took);
    timers[key] = setTimeout(() => read(key), Math.max(0, r.started + wait - Date.now()));
  }
  async function read(key) {
    const r = reads[key];
    if (r.running) {
      r.again = true;
      return;
    }
    const from = leader;
    if (!from) return;
    if (key !== "lanes" && reads.lanes.running) {
      r.held = true;
      return;
    }
    r.held = false;
    stop(key);
    r.running = true;
    r.again = false;
    r.started = Date.now();
    const before = r.error;
    let changed = false;
    try {
      const data = await from.host.engine.read(QUERIES[key], {});
      const text = JSON.stringify(data);
      changed = text !== r.text;
      if (changed) {
        r.data = data;
        r.text = text;
      }
      r.error = null;
      r.at = Date.now();
    } catch (e) {
      r.error = e instanceof Error ? e : new Error(String(e));
    }
    r.took = [...r.took, Date.now() - r.started].slice(-5);
    r.running = false;
    if (changed || r.error !== before) notify();
    if (r.again || (r.error && leader && leader !== from)) read(key);
    else schedule(key);
    if (key === "lanes") KEYS.filter((k) => reads[k].held).forEach(read);
  }
  const readAll = () => KEYS.forEach(read);
  function elect() {
    const keep = leader && leader.visible && mounts.has(leader.id);
    const next = keep ? leader : [...mounts.values()].find((m) => m.visible) || null;
    if (next === leader) return;
    unsubscribe.forEach((off) => off());
    unsubscribe = [];
    leader = next;
    if (!leader) return KEYS.forEach(stop);
    const { on, events } = leader;
    unsubscribe = Object.entries(EVENTS)
      .filter(([type]) => events?.includes(type))
      .map(([type, keys]) => on(type, () => keys.forEach(read), { scope: "workspace" }));
  }
  function join(props, changed) {
    const mount = { id: ++mountIds, ...props, changed };
    mounts.set(mount.id, mount);
    elect();
    if (mount.visible) readAll();
    return {
      update(next) {
        const shown = next.visible && !mount.visible;
        Object.assign(mount, next);
        elect();
        if (shown) readAll();
      },
      leave() {
        mounts.delete(mount.id);
        elect();
        if (!mounts.size) {
          KEYS.forEach(stop);
          coordinators.delete(workspace);
        }
      },
    };
  }
  function snapshot() {
    const ats = KEYS.map((key) => reads[key].at);
    return {
      lanes: reads.lanes,
      board: reads.board,
      status: reads.status,
      updated: ats.every(Boolean) ? Math.min(...ats) : 0,
    };
  }
  return { join, readAll, snapshot };
}

function coordinatorFor(workspace) {
  if (!coordinators.has(workspace)) coordinators.set(workspace, coordinator(workspace));
  return coordinators.get(workspace);
}

export function useSync(hooks, { workspace, host, on, events, visible, boardNotes }) {
  const [, tick] = hooks.useState(0);
  const mount = hooks.useRef(null);
  const live = { host, on, events, visible: !!visible, boardNotes: !!boardNotes };
  hooks.useEffect(() => {
    const handle = coordinatorFor(workspace).join(live, () => tick((n) => n + 1));
    mount.current = handle;
    return () => {
      mount.current = null;
      handle.leave();
    };
  }, [workspace]);
  hooks.useEffect(() => {
    mount.current?.update(live);
  }, [workspace, live.visible, live.boardNotes, host, on, events]);
  const sync = coordinatorFor(workspace);
  const view = (r) => ({ data: r.data, error: r.error, isFetching: r.running });
  const { lanes, board, status, updated } = sync.snapshot();
  return {
    lanes: view(lanes),
    board: view(board),
    status: view(status),
    updated,
    refresh: sync.readAll,
  };
}
