import { readFileSync } from "node:fs";

const [bundlePath, manifestPath] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const vars = Object.fromEntries(
  Object.entries(manifest.vars).map(([name, spec]) => [name, spec.default]),
);
const noop = () => null;
const effects = [];
const stubs = {
  useState: (value) => [typeof value === "function" ? value() : value, noop],
  useReducer: (_, value) => [value, noop],
  useRef: (value) => ({ current: value }),
  useMemo: (make) => make(),
  useCallback: (fn) => fn,
  useEffect: (fn) => effects.push(fn),
  useLayoutEffect: (fn) => effects.push(fn),
};
const hooks = new Proxy(stubs, {
  get(target, name) {
    if (!(name in target))
      throw new Error("the loader has no stub for hooks." + String(name));
    return target[name];
  },
});
const make = (await import(bundlePath)).default;
const Home = make({
  h: (tag, props, ...children) => ({ tag, props, children }),
  hooks,
  icon: noop,
  tokens: {},
});
const props = {
  host: {
    engine: { read: async () => ({}) },
    useContext: () => ({ workspace: "/r/App" }),
    hot: { data: {} },
  },
  window: { visible: true, dark: true },
  on: () => noop,
  events: [],
  intent: async () => true,
  cell: { state: { ...manifest.state }, vars, rows: { tabs: [], sessions: [] } },
  setState: async () => true,
  open: noop,
};
Home(props);
if (process.env.LOAD_CONTROL === "cancellable-read")
  effects.push(() => {
    let live = true;
    queueMicrotask(() => {
      if (live) Bun.file(process.env.MITO_FIXTURE + "/plan.md").text();
    });
    return () => {
      live = false;
    };
  });
const cleanups = [];
const mounted = effects.splice(0);
for (const effect of mounted) {
  const cleanup = effect();
  if (typeof cleanup === "function") cleanups.push(cleanup);
}
await new Promise((resolve) => setTimeout(resolve, 150));
for (const cleanup of cleanups) cleanup();
await new Promise((resolve) => setTimeout(resolve, 50));
console.log("effects run: " + mounted.length + ", cleanups run: " + cleanups.length);
process.exit(0);
