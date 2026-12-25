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
const WAIT_BEHIND = 200;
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
      },
    ]),
  );
  const timers = {};
  const queue = new Map();
  let wake = 0;
  let version = 0;
  let leader = null;
  let unsubscribe = [];
  const notify = () => {
    version++;
    mounts.forEach((m) => m.changed());
  };
  const shown = (m) => !!m && m.visible && m.current().visible;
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
  function halt() {
    KEYS.forEach(stop);
    queue.clear();
    clearTimeout(wake);
  }
  function schedule(key) {
    stop(key);
    if (!leader) return;
    const r = reads[key];
    const took = r.took.length ? Math.min(...r.took) : 0;
    const wait = Math.max(every(key), BACKOFF * took);
    timers[key] = setTimeout(
      () => request(key),
      Math.max(0, r.started + wait - Date.now()),
    );
  }
  function request(key) {
    if (!leader) return;
    if (!queue.has(key)) queue.set(key, Date.now());
    pump();
  }
  function pump() {
    clearTimeout(wake);
    if (!shown(leader)) return;
    const busy = KEYS.filter((key) => reads[key].running);
    const waiting = [...queue].filter(([key]) => !reads[key].running);
    if (!waiting.length) return;
    if (!busy.length) {
      run(waiting.sort((a, b) => a[1] - b[1])[0][0]);
      return pump();
    }
    if (busy.includes("lanes") || !queue.has("lanes") || reads.lanes.running) return;
    const left = queue.get("lanes") + WAIT_BEHIND - Date.now();
    if (left <= 0) return run("lanes");
    wake = setTimeout(pump, left);
  }
  async function run(key) {
    const r = reads[key];
    const from = leader;
    queue.delete(key);
    stop(key);
    r.running = true;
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
    if (r.error && leader && leader !== from) request(key);
    else schedule(key);
    pump();
  }
  const readAll = () => KEYS.forEach(request);
  function elect() {
    const keep = leader && leader.visible && mounts.has(leader.id);
    const next = keep ? leader : [...mounts.values()].find((m) => m.visible) || null;
    if (next === leader) return;
    unsubscribe.forEach((off) => off());
    unsubscribe = [];
    leader = next;
    if (!leader) return halt();
    const { on, events } = leader;
    unsubscribe = Object.entries(EVENTS)
      .filter(([type]) => events?.includes(type))
      .map(([type, keys]) =>
        on(type, () => keys.forEach(request), { scope: "workspace" }),
      );
    pump();
  }
  function join(props, changed, current, seen) {
    const mount = { id: ++mountIds, ...props, changed, current };
    const active = shown(leader);
    mounts.set(mount.id, mount);
    elect();
    if (seen !== version) changed();
    if (mount.visible && !active) readAll();
    return {
      update(next) {
        const appeared = next.visible && !mount.visible;
        const active = leader !== mount && shown(leader);
        Object.assign(mount, next);
        elect();
        if (appeared && !active) readAll();
      },
      leave() {
        mounts.delete(mount.id);
        elect();
        if (!mounts.size) {
          halt();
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
      version,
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
  const latest = hooks.useRef(live);
  latest.current = live;
  const sync = coordinatorFor(workspace);
  const { lanes, board, status, version, updated } = sync.snapshot();
  const seen = hooks.useRef(version);
  seen.current = version;
  hooks.useEffect(() => {
    const handle = coordinatorFor(workspace).join(
      live,
      () => tick((n) => n + 1),
      () => latest.current,
      seen.current,
    );
    mount.current = handle;
    return () => {
      mount.current = null;
      handle.leave();
    };
  }, [workspace]);
  hooks.useEffect(() => {
    mount.current?.update(live);
  }, [workspace, live.visible, live.boardNotes, host, on, events]);
  const view = (r) => ({ data: r.data, error: r.error, isFetching: r.running });
  return {
    lanes: view(lanes),
    board: view(board),
    status: view(status),
    updated,
    refresh: sync.readAll,
  };
}
