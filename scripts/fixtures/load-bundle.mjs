import { readFileSync } from "node:fs";

const [bundlePath, manifestPath] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const vars = Object.fromEntries(
  Object.entries(manifest.vars).map(([name, spec]) => [name, spec.default]),
);
const noop = () => null;
const hooks = {
  useState: (value) => [typeof value === "function" ? value() : value, noop],
  useEffect: noop,
  useRef: (value) => ({ current: value }),
  useMemo: (make) => make(),
  useCallback: (fn) => fn,
};
const make = (await import(bundlePath)).default;
const Home = make({
  h: (tag, props, ...children) => ({ tag, props, children }),
  hooks,
  icon: noop,
  tokens: {},
});
Home({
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
});
