const make = (await import(process.argv[2])).default;
const noop = () => null;
make({
  h: noop,
  hooks: {
    useState: noop,
    useEffect: noop,
    useMemo: noop,
    useRef: noop,
    useCallback: noop,
  },
  icon: noop,
  tokens: {},
});
