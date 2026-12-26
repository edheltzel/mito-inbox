import threadStyle from "./inbox.css";
import {
  labels,
  root,
  name,
  today,
  age,
  snoozeUntil,
  triageKey,
  displayTitle,
} from "./util.mjs";
import { configFrom } from "./config.mjs";
import { CAP, migrateState } from "./storage.mjs";
import { stepLine } from "./steps.mjs";
import { message, collect } from "./messages.mjs";
import { settingsImpl } from "./ui/settings.mjs";
import { chipsImpl, stripImpl } from "./ui/topbar.mjs";
import { toolsImpl } from "./ui/toolbar.mjs";
import { bulkBarImpl, selectAllBarImpl } from "./ui/bulk.mjs";
import { narrowTopImpl, projectButtonsImpl } from "./ui/navigation.mjs";
import {
  archivedListImpl,
  groupImpl,
  itemImpl,
  threadItemImpl,
  threadLayoutImpl,
  threadListImpl,
  threadSectionImpl,
} from "./ui/list.mjs";
import { conversationImpl, detailImpl } from "./ui/reader.mjs";
import { keysImpl } from "./keyboard.mjs";
import {
  addEntryImpl,
  archiveImpl,
  bulkArchiveImpl,
  bulkReadImpl,
  bulkSkipImpl,
  bulkUnarchiveImpl,
  bulkUnreadImpl,
  dropSplitImpl,
  groupPickImpl,
  markUnreadImpl,
  selectAllImpl,
  showImpl,
  togglePickImpl,
  unarchiveImpl,
} from "./actions.mjs";
import { allConvosImpl, statsImpl } from "./threads.mjs";
import { useSync } from "./sync.mjs";
import { pastMatches } from "./search.mjs";
import { pastImpl } from "./ui/past.mjs";
import { docsSelections, docsSnapshot } from "./ed.mjs";
import { plansImpl } from "./ui/plans.mjs";
import { switcherImpl } from "./ui/shell.mjs";
import { migrateFold, missedFold } from "./grouping.mjs";
import { groupKeysImpl } from "./ui/grouping.mjs";
import { statusMenuImpl, statusRowImpl } from "./ui/status.mjs";
import { todosImpl } from "./ui/todos.mjs";
import { todoGroups } from "./todos.mjs";
import { scopeImpl, threadsImpl } from "./ui/threads.mjs";

export default ({ h, hooks, icon, tokens }) =>
  function Home({ host, window: win, on, events, intent, cell, setState, open: visit }) {
    const cfg = configFrom(cell.vars);
    const defaults = {
      query: "",
      types: [],
      places: [],
      states: [],
      sort: "urgency",
      quick: "all",
      unread: false,
    };
    const [options, apply] = hooks.useState({
      ...defaults,
      ...(host.hot?.data.inbox || host.hot?.data.atlas),
    });
    const [popup, menu] = hooks.useState(null);
    const [todoPicked, setTodoPicked] = hooks.useState(null);
    const search = hooks.useRef(null),
      panel = hooks.useRef(null);
    const trigger = hooks.useRef(null);
    const [statusAt, setStatusAt] = hooks.useState(null);
    hooks.useEffect(() => {
      if (!statusAt || !panel.current) return;
      const home = panel.current,
        doc = home.ownerDocument,
        view = doc.defaultView;
      const el = home.querySelector(".statusMenu");
      if (!el) return;
      el.style.maxHeight = Math.max(120, statusAt.y - 14) + "px";
      el.style.left = "0px";
      el.style.top = "0px";
      const origin = el.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(statusAt.x, view.innerWidth - box.width - 8));
      const top = Math.max(8, statusAt.y - 6 - box.height);
      el.style.left = left - origin.left + "px";
      el.style.top = top - origin.top + "px";
      el.style.visibility = "visible";
      if (!el.contains(doc.activeElement))
        el.querySelector("button")?.focus({ preventScroll: true });
      const outside = (e) => !el.contains(e.target) && !e.target.closest?.(".navItemRow");
      const dismiss = (e) => {
        if (outside(e)) setStatusAt(null);
      };
      const anchor = statusAt.trigger;
      const follow = () => {
        if (!anchor?.isConnected || !anchor.getClientRects().length) {
          const held = el.contains(doc.activeElement);
          setStatusAt(null);
          if (held) settleFocus(anchor);
          return;
        }
        const at = (anchor.closest(".navItemRow") || anchor).getBoundingClientRect();
        if (at.left !== statusAt.x || at.top !== statusAt.y)
          setStatusAt({ ...statusAt, x: at.left, y: at.top });
      };
      const watch =
        typeof view.ResizeObserver === "function"
          ? new view.ResizeObserver(follow)
          : null;
      watch?.observe(home);
      if (anchor) watch?.observe(anchor);
      doc.addEventListener("pointerdown", dismiss, true);
      doc.addEventListener("focusin", dismiss);
      view.addEventListener("resize", follow);
      return () => {
        watch?.disconnect();
        doc.removeEventListener("pointerdown", dismiss, true);
        doc.removeEventListener("focusin", dismiss);
        view.removeEventListener("resize", follow);
      };
    }, [statusAt]);
    const popover = [
      "filters",
      "sort",
      "group",
      "help",
      "actions",
      "todoFilter",
    ].includes(popup);
    function closePopover() {
      menu(null);
      trigger.current?.focus();
    }
    function togglePopover(id, e) {
      trigger.current = e.currentTarget;
      menu(popup === id ? null : id);
    }
    hooks.useEffect(() => {
      if (!popover || !panel.current) return;
      const bar = panel.current.querySelector(".bar");
      const doc = panel.current.ownerDocument;
      const dismiss = (e) => {
        if (!bar?.contains(e.target) || e.target.closest(".searchBox")) menu(null);
      };
      doc.addEventListener("pointerdown", dismiss, true);
      doc.addEventListener("focusin", dismiss);
      bar?.querySelector(".sheet input,.sheet button")?.focus({ preventScroll: true });
      return () => {
        doc.removeEventListener("pointerdown", dismiss, true);
        doc.removeEventListener("focusin", dismiss);
      };
    }, [popup]);
    const [folder, browse] = hooks.useState(0);
    const [pastOpen, setPastOpen] = hooks.useState({ query: "", keys: {} });
    const [attachment, preview] = hooks.useState(null);
    hooks.useEffect(() => {
      if (attachment) panel.current?.querySelector(".evidence header button")?.focus();
    }, [attachment]);
    const [selected, select] = hooks.useState(null);
    const [drafts, write] = hooks.useState({});
    const [busy, lock] = hooks.useState(false);
    const [failure, fail] = hooks.useState("");
    const [editing, edit] = hooks.useState(false);
    const [compose, create] = hooks.useState(false);
    const input = hooks.useRef(null);
    const reader = hooks.useRef(null);
    hooks.useEffect(() => {
      const home = panel.current;
      if (!home) return;
      const doc = home.ownerDocument,
        view = doc.defaultView;
      const find = (test) => {
        let node = home.parentElement;
        while (node && node !== doc.body) {
          if (test(view.getComputedStyle(node))) return node;
          node = node.parentElement;
        }
        return null;
      };
      const clip = find((s) => s.overflowX !== "visible");
      const pane = find((s) => /auto|scroll/.test(s.overflowY));
      const fit = () => {
        home.style.maxWidth = "";
        const box = (clip || doc.body).getBoundingClientRect();
        const own = home.getBoundingClientRect();
        const right = Math.min(box.right, view.innerWidth);
        if (own.right > right + 1)
          home.style.maxWidth = Math.max(240, right - own.left) + "px";
        const layout = home.querySelector(".layout");
        if (!layout) return;
        const frame = pane ? pane.getBoundingClientRect() : null;
        const bottom = Math.min(
          frame ? frame.top + pane.clientHeight : view.innerHeight,
          view.innerHeight,
        );
        const height = Math.floor(bottom - layout.getBoundingClientRect().top - 12);
        layout.style.height = height > 240 ? height + "px" : "";
      };
      fit();
      const watch = new view.ResizeObserver(() => fit());
      if (clip) watch.observe(clip);
      if (pane && pane !== clip) watch.observe(pane);
      view.addEventListener("resize", fit);
      return () => {
        watch.disconnect();
        view.removeEventListener("resize", fit);
      };
    });
    hooks.useEffect(() => {
      if (reader.current) reader.current.scrollTop = 0;
    }, [selected?.key]);
    const refocus = hooks.useRef(null);
    hooks.useEffect(() => {
      if (refocus.current && !selected && !compose) runFocus();
    });
    hooks.useEffect(() => {
      const home = panel.current;
      if (!home || !selected || compose) return;
      const held = home.ownerDocument.activeElement;
      if (!held || !home.contains(held) || !held.getClientRects().length)
        home.focus({ preventScroll: true });
    }, [selected?.key, selected?.receipt]);
    hooks.useEffect(() => {
      if (selected?.receipt)
        panel.current?.querySelector(".reader>header button")?.focus();
    }, [selected?.receipt]);
    const [todoMissing, setTodoMissing] = hooks.useState("");
    const readerFocus = hooks.useRef(false);
    const missingStale = hooks.useRef(false);
    hooks.useEffect(() => {
      if (missingStale.current) setTodoMissing("");
    });
    hooks.useEffect(() => {
      if ((cell.state.view || "inbox") !== "todos") setTodoMissing("");
    }, [cell.state.view]);
    hooks.useEffect(() => {
      if (!readerFocus.current || (cell.state.view || "inbox") !== "inbox") return;
      const reader = panel.current?.querySelector(".reader");
      if (!reader) return;
      readerFocus.current = false;
      (reader.querySelector("header button") || reader).focus({ preventScroll: true });
    });
    const context = host.useContext();
    const sync = useSync(hooks, {
      workspace: context?.workspace ?? "",
      host,
      on,
      events,
      visible: win.visible,
      boardNotes: cfg.boardNotes,
    });
    const { lanes, board, status } = sync;
    const lead = status.data?.tabId;
    const tab = lead && cell.rows?.tabs?.find((t) => t.text === lead)?.fields;
    const lane = lead && lanes.data?.lanes?.find((l) => l.tabId === lead);
    const session =
      lead && cell.rows?.sessions?.find((s) => s.fields?.tabId === lead)?.fields;
    const working =
      tab?.working != null
        ? tab.working === "true"
        : lane
          ? lane.phase === "running"
          : null;
    const previous = hooks.useRef(working);
    const lastTurn = hooks.useRef(
      host.hot?.data.inboxTurn || host.hot?.data.atlasTurn || {},
    );
    hooks.useEffect(() => {
      if (!lead) return;
      function done() {
        lastTurn.current = { id: lead, time: Date.now() };
        if (host.hot) host.hot.data.inboxTurn = lastTurn.current;
      }
      if (previous.current === true && working === false) done();
      previous.current = working;
      if (events?.includes("turn-done"))
        return on(
          "turn-done",
          (e) => {
            if (e.tabId === lead) done();
          },
          { scope: "workspace" },
        );
    }, [working, lead, on]);
    const refresh = hooks.useRef();
    const lastUpdate = hooks.useRef(Date.now());
    if (sync.updated) lastUpdate.current = sync.updated;
    const [now, setNow] = hooks.useState(Date.now());
    hooks.useEffect(() => {
      if (!win.visible) return;
      const timer = setInterval(() => setNow(Date.now()), 15000);
      return () => clearInterval(timer);
    }, [win.visible]);
    const elapsed = Math.max(0, Math.floor((now - lastUpdate.current) / 1000));
    const docsSel = docsSelections(hooks);
    const [lastOpened, remember] = hooks.useState(null);
    const [note, tell] = hooks.useState(null);
    const [picked, setPicked] = hooks.useState([]);
    const anchor = hooks.useRef(null);
    const viewSig = JSON.stringify([
      folder,
      options.quick,
      options.types,
      options.places,
      options.query,
      options.states,
      options.unread,
      cell.state.grouping,
    ]);
    const keepPicks = hooks.useRef(false);
    const migrate = hooks.useRef(null);
    hooks.useEffect(() => {
      if (keepPicks.current) {
        keepPicks.current = false;
        return;
      }
      setPicked([]);
      anchor.current = null;
    }, [viewSig]);
    hooks.useEffect(() => {
      const set = migrate.current;
      if (set && Object.keys(set).length) setState({ set });
    });
    const [quickEl, quickRef] = hooks.useState(null);
    const [more, setMore] = hooks.useState(false);
    const measure = hooks.useRef(null);
    hooks.useEffect(() => {
      const el = quickEl;
      if (!el) {
        measure.current = null;
        return setMore(false);
      }
      const check = () => {
        const next = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
        setMore((prev) => (prev === next ? prev : next));
      };
      measure.current = check;
      check();
      el.addEventListener("scroll", check);
      const watch = new el.ownerDocument.defaultView.ResizeObserver(check);
      watch.observe(el);
      return () => {
        measure.current = null;
        el.removeEventListener("scroll", check);
        watch.disconnect();
      };
    }, [quickEl]);
    hooks.useEffect(() => {
      if (measure.current) measure.current();
    });
    hooks.useEffect(() => {
      if (!note) return;
      const timer = setTimeout(() => tell(null), 10000);
      return () => clearTimeout(timer);
    }, [note]);

    refresh.current = sync.refresh;

    const boardCards = Array.isArray(board.data?.cards) ? board.data.cards : null;
    hooks.useEffect(() => {
      const migration = migrateState(cell.state);
      if (!migration) return;
      setState({ set: migration.patch }).then((saved) => {
        if (!saved)
          fail("Could not update saved state. It may reset when the panel reloads.");
        else if (migration.trimmed.length)
          tell({
            text:
              "Saved state was over its limit and was trimmed: " +
              migration.trimmed.join(", ") +
              ".",
          });
      });
    }, [cell.state.stateVersion]);
    const foldMisses = hooks.useRef(new Map());
    hooks.useEffect(() => {
      if (lanes.error || lanes.isFetching || !Array.isArray(lanes.data?.lanes)) return;
      const groups = todoGroups(lanes.data.lanes, { empty: true });
      const list = migrateFold(cell.state.fold || [], "todos", groups);
      const drop = missedFold(list, "todos", groups, foldMisses.current, 3);
      if (drop.size) setState({ set: { fold: list.filter((k) => !drop.has(k)) } });
    }, [lanes.data]);
    const confirmed = cell.state.confirmed || [];
    hooks.useEffect(() => {
      if (!cfg.receipts || !boardCards || !cell.state.history?.length) return;
      const delivered = new Set(
        boardCards.flatMap((card) =>
          Array.from((card.note || "").matchAll(/^Delivered: +(\S+)/gm), (m) => m[1]),
        ),
      );
      const added = cell.state.history
        .map((a) => a.receipt)
        .filter((id) => delivered.has(id) && !confirmed.includes(id));
      if (added.length)
        setState({
          set: { confirmed: [...added, ...confirmed].slice(0, 200) },
        });
    }, [boardCards, cell.state.history, cell.state.confirmed]);
    if (!Array.isArray(lanes.data?.lanes) || status.data?.enabled === false)
      return h(
        "div",
        {
          "data-mito-home": "",
          role: "status",
          className: "home feedback",
          style: {
            "--fg": tokens.foreground,
            "--wash": tokens.mutedBackground,
            "--focus": tokens.ring,
          },
        },
        status.data?.enabled === false
          ? "Turn on " + cfg.agent + " to see your lanes."
          : lanes.error
            ? h(
                "div",
                null,
                "Cannot reach " + cfg.agent + ".",
                h("button", { onClick: () => refresh.current() }, "Retry"),
              )
            : h(
                "div",
                { "aria-busy": true },
                "Checking projects…",
                [1, 2, 3].map((i) =>
                  h("div", {
                    key: i,
                    style: {
                      height: 40,
                      background: "color-mix(in srgb,var(--fg) 8%,transparent)",
                      marginTop: 8,
                      borderRadius: 6,
                    },
                  }),
                ),
              ),
      );
    const cards = !boardCards
      ? []
      : cfg.boardNotes
        ? boardCards
        : boardCards.map((c) => (c.note ? { ...c, note: "" } : c));
    const { buckets, projects, errors, notices } = collect(lanes.data, cards, cfg.agent, {
      showFailures: !!cell.state.show_failures,
    });
    const repoLabel = new Map();
    const allRows = [...buckets.flat(), ...projects.flatMap((p) => p.rows)];
    for (const r of allRows)
      if (r.repo && r.project && r.project !== name(r.repo) && !repoLabel.has(r.repo))
        repoLabel.set(r.repo, r.project);
    const labelOf = (key) => repoLabel.get(key) || (key?.includes("/") ? name(key) : key);
    for (const r of allRows) if (r.repo) r.project = labelOf(r.repo);
    const repoByLabel = new Map(
      allRows.filter((r) => r.repo).map((r) => [r.project, r.repo]),
    );
    const placeOf = (r) => r.repo || repoByLabel.get(r.project) || r.project;
    const receipts = new Map();
    for (const card of cfg.receipts ? boardCards || [] : [])
      for (const match of (card.note || "").matchAll(
        /^(Delivered|Failed): +(\S+) *(.*)$/gm,
      )) {
        receipts.set(match[2], {
          delivered: match[1] === "Delivered",
          reason: match[3],
        });
      }
    const outbox = (cell.state.history || []).map((entry) => ({
      ...entry,
      label: entry.label,
      repo: entry.repo || repoByLabel.get(entry.project),
      project: labelOf(entry.repo || repoByLabel.get(entry.project)) || entry.project,
      delivered: cfg.receipts ? confirmed.includes(entry.receipt) : true,
      ...receipts.get(entry.receipt),
    }));
    const history = outbox.filter((entry) => entry.delivered);
    const sending = outbox.filter((entry) => !entry.delivered);
    const read = cell.state.seen || [];
    const pending = [...buckets[0], ...buckets[1]];
    for (const i of [0, 1])
      buckets[i] = buckets[i]
        .filter(
          (r) => !cfg.receipts || !outbox.some((a) => a.key === r.key && a.delivered),
        )
        .sort((a, b) => a.time - b.time);
    const button = (props, ...children) =>
      h("button", { type: "button", ...props }, ...children);
    const clock = (value) =>
      value
        ? new Date(value).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })
        : "";
    const iconButton = (title, symbol, action) =>
      button({ title, "aria-label": title, onClick: action }, icon(symbol));
    const text = (value, cls = "cut") =>
      h("span", { className: cls, title: value }, value);
    const actionMode = cell.state.actions || "both";
    const act = (label, symbol, onClick, o = {}) =>
      button(
        {
          className: "actbtn t-" + actionMode + (o.className ? " " + o.className : ""),
          title: o.title || label,
          "aria-label": o.aria || label,
          disabled: o.disabled,
          onClick,
        },
        h("span", { className: "ico" }, icon(symbol)),
        h("span", { className: "lbl" }, label),
        o.kbd && h("kbd", { className: "lbl" }, o.kbd),
      );
    const count = (n, title = "Items in this group", badge = false) =>
      h("span", { className: badge && n ? "count badge" : "count", title }, n);
    const accent = (light, dark) =>
      `color-mix(in srgb, ${win.dark ? dark : light} ${win.dark ? 80 : 68}%, var(--fg))`;
    const theme = {
      className: "home",
      ref: panel,
      tabIndex: -1,
      onKeyDownCapture: keys,
      style: {
        "--blocker": accent("#e5484d", "#ff6166"),
        "--question": accent("#a35200", "#ffb224"),
        "--review": accent("#0068d6", "#52a8ff"),
        "--fyi": accent("#297a3a", "#63c174"),
        "--quiet-text": tokens.muted,
        "--wash": tokens.mutedBackground,
        "--focus": tokens.ring,
        "--fg": tokens.foreground,
        "--edge": tokens.border,
        "--surface": "var(--surface-strong,var(--background))",
        "--good": "var(--ok,var(--foreground))",
        "--warn-ink": tokens.warning,
        colorScheme: win.dark ? "dark" : "light",
        "--on-primary": "var(--primary-foreground, var(--background))",
        "--action": tokens.primary,
      },
    };
    const typeOf = (r) =>
      r.receipt || r.kind >= 2 || r.kind < 0
        ? "FYI"
        : r.kind === 0 && !r.choices?.length
          ? "Blocker"
          : r.review && !r.choices?.length
            ? "Review"
            : "Question";
    const allNeeds = [...buckets[0], ...buckets[1]];
    const quiet = projects
      .flatMap((p) => p.rows)
      .filter((r) => r.kind < 0 || (r.kind === 3 && !today(r.time)));
    const completions = buckets[3].map((r) => ({
      ...r,
      key:
        "done:" +
        (r.completionKey || (r.repo || r.project) + ":" + (r.cardId || r.id || r.title)) +
        ":" +
        r.time,
      kind: 3,
    }));
    const stamp = (r) => r.key + "@" + (r.changed || r.time || 0);
    const unseen = (r) =>
      !r.receipt &&
      !read.includes(stamp(r)) &&
      (r.kind === 0 || r.kind === 1 || r.notice || r.fyi || r.key.startsWith("done:"));
    const available = [
      ...allNeeds,
      ...buckets[2],
      ...completions,
      ...quiet,
      ...notices,
      ...outbox,
    ];
    const projectNames = [
      ...new Set([
        ...projects.filter((p) => p.key).map((p) => p.key),
        ...available.map(placeOf),
      ]),
    ].filter(Boolean);
    const {
      types,
      places,
      query,
      sort,
      states = [],
      quick = "all",
      unread: onlyUnread = false,
    } = options;
    const quickRow = (r, q) =>
      q === "needs"
        ? !r.receipt && (r.kind === 0 || r.kind === 1) && !skippedRow(r)
        : q === "review"
          ? !!r.links?.some((a) => a.type !== "Link")
          : q === "tasks"
            ? !!r.cardId
            : q === "running"
              ? r.kind === 2
              : true;
    const activeFilters = !!(
      places.length ||
      types.length ||
      query ||
      states.length ||
      quick !== "all" ||
      onlyUnread
    );
    const byMessage = (cell.state.grouping || "threads") === "messages";
    const current = () => ({
      quick,
      types,
      places,
      unread: onlyUnread,
      query,
      states,
    });
    const everything = {
      quick: "all",
      types: [],
      places: [],
      unread: false,
      query: "",
      states: [],
    };
    const visibleWith = (r, o, keep) =>
      (keep || !archivedRow(r)) &&
      (!byMessage ||
        (quickRow(r, o.quick) &&
          (!o.types.length || o.types.includes(typeOf(r))) &&
          (!o.unread || unseen(r)))) &&
      (!o.places.length || o.places.includes(placeOf(r))) &&
      (!o.query.trim() ||
        [r.title, r.project, r.context, r.question, r.breadcrumb, r.label, r.answer]
          .join(" ")
          .toLowerCase()
          .includes(o.query.toLowerCase().trim())) &&
      (!o.states.length ||
        (!r.receipt &&
          o.states.includes(r.kind) &&
          (r.kind !== 3 || r.key.startsWith("done:"))));
    const visible = (r) => visibleWith(r, current());
    const countFor = (over = {}) =>
      byMessage
        ? available.filter((r) => visibleWith(r, { ...current(), ...over })).length
        : threadsFor(over).length;
    const order = (a, b) =>
      sort === "newest"
        ? (b.sent || b.time) - (a.sent || a.time)
        : sort === "project"
          ? (a.project || "").localeCompare(b.project || "")
          : 0;
    const summary = labels.map((label, index) => ({
      label,
      rows: index === 3 ? completions : buckets[index],
    }));
    const records = new Map(
      (cell.state.triage || [])
        .filter((t) => !t.until || t.until > now)
        .map((t) => [t.key, t]),
    );
    const stateFor = (row) => !row.receipt && records.get(triageKey(row))?.action;
    const normal = (rows) => rows.filter((row) => !stateFor(row));
    const unreadCount = () => convos.filter((t) => t.unread).length;
    const ruleStamp = (r) => "rule:" + r.receipt;
    const ruleUnread = (r) => !read.includes(ruleStamp(r));
    const grouping = cell.state.grouping || "threads";
    const parent = new Map();
    const findRoot = (node) => {
      while (parent.get(node) !== node) {
        parent.set(node, parent.get(parent.get(node)));
        node = parent.get(node);
      }
      return node;
    };
    const join = (a, b) => {
      for (const n of [a, b]) if (!parent.has(n)) parent.set(n, n);
      const ra = findRoot(a),
        rb = findRoot(b);
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    };
    for (const c of cards) {
      join("card:" + c.id, "card:" + c.id);
      for (const id of [
        c.laneTabId,
        ...Array.from((c.note || "").matchAll(/^Lane: *(\S+)/gim), (m) => m[1]),
      ])
        if (id) join("card:" + c.id, "lane:" + id);
    }
    const rootOf = (node) =>
      parent.has(node) ? findRoot(node).replace(/^(card|lane):/, "") : null;
    const workOf = (r) =>
      (r.cardId && rootOf("card:" + r.cardId)) ||
      r.cardId ||
      (r.id && rootOf("lane:" + r.id)) ||
      r.id ||
      r.completionKey ||
      r.key;
    const trimProject = (title, project) => {
      const t = (title || "").trim();
      if (
        !project ||
        !t.toLowerCase().startsWith(project.toLowerCase()) ||
        !/^(?:$|[\s:·—–-])/.test(t.slice(project.length))
      )
        return t;
      const rest = t.slice(project.length).replace(/^[\s:·—–-]+/, "");
      return rest ? rest[0].toUpperCase() + rest.slice(1) : t;
    };
    const rowByKey = new Map(available.filter((r) => !r.receipt).map((r) => [r.key, r]));
    const forced = cell.state.unread || [];
    const skipList = cell.state.skipped || [];
    const archList = cell.state.archived || [];
    const archKey = (entry) => entry.slice(0, entry.lastIndexOf("@"));
    const archAt = new Map(
      archList.map((entry) => {
        const [at, sig, hashes] = entry.slice(entry.lastIndexOf("@") + 1).split("#");
        const v2 = hashes?.startsWith("2:");
        return [
          archKey(entry),
          {
            at: Number(at) || 0,
            sig,
            v2,
            hashes:
              hashes === undefined
                ? null
                : new Set((v2 ? hashes.slice(2) : hashes).split(".")),
          },
        ];
      }),
    );
    const hashOf = (value) => {
      let hash = 2166136261;
      for (const ch of value) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
      return (hash >>> 0).toString(36);
    };
    const noAsk = hashOf("");
    const opened = new Map(
      (cell.state.opened || []).map((entry) => {
        const cut = entry.lastIndexOf("@");
        const [at, mark] = entry.slice(cut + 1).split("#");
        return [entry.slice(0, cut), { at: Number(at) || 0, mark: mark || "" }];
      }),
    );
    const changedAt = (m) => m.changed || m.time || 0;
    const openedList = (updates) =>
      [
        ...updates.map((t) => t.key + "@" + t.newest + "#" + t.newestMark),
        ...[...opened]
          .filter(([key]) => !updates.some((t) => t.key === key))
          .map(([key, o]) => key + "@" + o.at + "#" + o.mark),
      ]
        .sort(
          (a, b) =>
            liveThread(b.slice(0, b.lastIndexOf("@"))) -
            liveThread(a.slice(0, a.lastIndexOf("@"))),
        )
        .slice(0, CAP);
    const addSplit = (id) => {
      const alive = new Set(available.flatMap((r) => [r.id, r.key, "msg:" + r.key]));
      const list = [...splits.filter((s) => s !== id), id];
      return [
        ...list.filter((s) => !alive.has(s)),
        ...list.filter((s) => alive.has(s)),
      ].slice(-CAP);
    };
    const liveThread = (key) => (byThread.has(key) ? 1 : 0);
    const fitSeen = (list) => {
      const live = new Set(available.map(stamp));
      const unique = [...new Set(list)];
      return [
        ...unique.filter((s) => live.has(s)),
        ...unique.filter((s) => !live.has(s)),
      ].slice(0, CAP);
    };
    const saved = (ok) =>
      ok || fail("Could not save read marks. They may reset when the panel reloads.");
    const markOf = (list) => {
      let hash = 2166136261;
      for (const ch of list.map(stamp).sort().join("|"))
        hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
      return (hash >>> 0).toString(36);
    };
    const unreadSince = (own, key) => {
      const o = opened.get(key) || { at: 0, mark: "" };
      const same = markOf(own.filter((m) => changedAt(m) === o.at)) === o.mark;
      return own.some(
        (m) => unseen(m) && (changedAt(m) > o.at || (changedAt(m) === o.at && !same)),
      );
    };
    const splits = cell.state.splits || [];
    const laneSplitOf = (r) => splits.find((id) => id === r.id || id === r.key);
    const splitOf = (r) =>
      splits.includes("msg:" + r.key) ? "msg:" + r.key : laneSplitOf(r);
    const baseKeyOf = (r) => placeOf(r) + "/" + workOf(r);
    const threadKeyOf = (r) => {
      if (!r.receipt) {
        const split = splitOf(r);
        return split ? placeOf(r) + "/split:" + split : baseKeyOf(r);
      }
      const source = rowByKey.get(r.about || r.key);
      if (source) return threadKeyOf(source);
      if (!r.thread) return null;
      const split = r.thread.split("/split:")[1];
      if (!split || splits.includes(split)) return r.thread;
      const moved = split.startsWith("msg:")
        ? rowByKey.get(split.slice(4))
        : available.find((m) => !m.receipt && m.id === split);
      return moved ? threadKeyOf(moved) : r.thread;
    };
    const when = (r) => r.sent || r.time || 0;
    const urgency = (r) =>
      r.receipt
        ? 9
        : r.kind === 0
          ? 0
          : r.kind === 1
            ? 1
            : r.kind === 2
              ? 2
              : r.notice
                ? 3
                : r.kind === 3
                  ? 4
                  : 5;
    const senderOf = (m) =>
      m.receipt ? "You" : m.notice ? cfg.agent : m.label || m.title;
    const delivery = (m) =>
      m.delivered
        ? cfg.receipts
          ? "Delivered"
          : "Sent"
        : m.reason != null
          ? "Failed, retry"
          : "Sending…";
    const bodyOf = (m) =>
      m.receipt
        ? delivery(m) + " · " + m.answer
        : m.kind === 0 || m.kind === 1
          ? m.question || m.title
          : m.kind === 2
            ? stepLine(m)
            : m.notice
              ? [m.question, m.context !== m.question && m.context]
                  .filter(Boolean)
                  .join(": ")
              : m.context || m.title;
    const byThread = new Map();
    for (const r of available) {
      const key = threadKeyOf(r);
      if (!key) continue;
      if (!byThread.has(key)) byThread.set(key, { key, place: placeOf(r), messages: [] });
      byThread.get(key).messages.push(r);
    }
    const allConvos = allConvosImpl(() => ({
      archAt,
      byThread,
      cards,
      changedAt,
      forced,
      hashOf,
      markOf,
      noAsk,
      skipList,
      stateFor,
      trimProject,
      typeOf,
      unreadSince,
      urgency,
      when,
    }));
    const convos = allConvos.filter((t) => !t.archived);
    const archivedConvos = allConvos.filter((t) => t.archived);
    const archivedKeys = new Set(archivedConvos.map((t) => t.key));
    const skippedKeys = new Set(allConvos.filter((t) => t.skipped).map((t) => t.key));
    function skippedRow(r) {
      return skippedKeys.has(threadKeyOf(r));
    }
    function archivedRow(r) {
      return archivedKeys.has(threadKeyOf(r));
    }
    const splitAway = new Map();
    for (const r of available)
      if (!r.receipt && splitOf(r)) {
        const split = splitOf(r);
        const lane = laneSplitOf(r);
        const base =
          split === lane || !lane ? baseKeyOf(r) : placeOf(r) + "/split:" + lane;
        if (!splitAway.has(base)) splitAway.set(base, new Map());
        splitAway
          .get(base)
          .set(
            split,
            split.startsWith("msg:")
              ? "“" + bodyOf(r).slice(0, 60) + (bodyOf(r).length > 60 ? "…" : "") + "”"
              : r.label || r.title,
          );
      }
    const threadFor = (r) =>
      r &&
      allConvos.find((t) =>
        t.messages.some((m) =>
          r.receipt ? m.receipt === r.receipt : !m.receipt && m.key === r.key,
        ),
      );
    const openThread = selected && !compose && threadFor(selected);
    const quickTest = {
      all: () => true,
      needs: (t) => t.needs,
      review: (t) => t.review,
      tasks: (t) => t.task,
      running: (t) => t.running,
    };
    const threadsFor = (over = {}) => {
      const o = { ...current(), ...over };
      const pool =
        o.quick === "running"
          ? [...convos, ...archivedConvos.filter((t) => t.running)]
          : convos;
      return pool.filter(
        (t) =>
          t.messages.some((r) => visibleWith(r, o, t.archived)) &&
          (quickTest[o.quick] || quickTest.all)(t) &&
          (!o.types.length || o.types.includes(t.type)) &&
          (!o.unread || t.unread),
      );
    };
    const matchingThreads = () => threadsFor();
    const results = available.filter(visible).sort(order);
    const viewThreads =
      folder === 3
        ? archivedConvos
        : folder === 0 && grouping !== "messages"
          ? threadLayout()
              .sections.filter(([key, , , open]) =>
                (cell.state.fold || []).includes(key) ? open === false : open !== false,
              )
              .flatMap(([, , rows]) => rows)
          : [];
    const poolThreads =
      folder === 3
        ? archivedConvos
        : folder === 0 && grouping !== "messages"
          ? threadLayout().sections.flatMap(([, , rows]) => rows)
          : [];
    const viewKeys = new Set(viewThreads.map((t) => t.key));
    const pickedThreads = poolThreads.filter((t) => picked.includes(t.key));
    const pickedCount = pickedThreads.length;
    const viewPicked = viewThreads.filter((t) => picked.includes(t.key)).length;

    const rules = history
      .filter((r) => cell.state.rules?.includes(r.receipt))
      .sort(order);
    const title = ["Inbox", "Decisions", "Settings", "Archived"][folder];
    const active = selected && !compose;
    const clear = () => {
      preview(null);
      menu(null);
      select(null);
      create(false);
      edit(false);
      fail("");
    };
    function go(page) {
      clear();
      browse(page);
      menu(null);
    }
    function setOptions(patch) {
      clear();
      if (
        popup === "filters" &&
        (patch.types || patch.places || patch.states) &&
        patch !== defaults
      )
        menu("filters");
      browse(0);
      const next = { ...options, ...patch };
      if (host.hot) host.hot.data.inbox = next;
      apply(next);
    }
    const toggle = (key, item) =>
      setOptions({
        [key]: options[key].includes(item)
          ? options[key].filter((v) => v !== item)
          : [...options[key], item],
      });
    function back(prefer) {
      const id = selected?.receipt || selected?.key;
      const thread = threadFor(selected)?.key;
      const next = typeof prefer === "string" ? prefer : null;
      clear();
      refocus.current = { next, id, thread };
      requestAnimationFrame(runFocus);
    }
    function runFocus() {
      const want = refocus.current;
      if (!want) return;
      refocus.current = null;
      const all = [...(panel.current?.querySelectorAll(".mail") || [])];
      const target =
        (want.next && all.find((n) => n.dataset.key === want.next)) ||
        all.find((n) => n.dataset.key === want.id || n.dataset.key === want.thread);
      (target || search.current || panel.current)?.focus();
    }
    function keys(e) {
      if ((cell.state.view || "inbox") === "todos")
        return groupKeysImpl(() => ({ closePopover, id: "todoFilter", panel, popup }), e);
      if ((cell.state.view || "inbox") !== "inbox") return;
      return keysImpl(
        () => ({
          allConvos,
          archive,
          attachment,
          available,
          back,
          clearPicks,
          closePopover,
          closeStatus,
          compose,
          convos,
          folder,
          go,
          keepPicks,
          lastOpened,
          markUnread,
          menu,
          panel,
          pickedCount,
          popover,
          popup,
          preview,
          query,
          search,
          selected,
          setOptions,
          statusAt,
          threadFor,
          togglePick,
          trigger,
          unarchive,
          viewThreads,
        }),
        e,
      );
    }
    function markUnread(row) {
      return markUnreadImpl(
        () => ({
          back,
          forced,
          menu,
          opened,
          openedList,
          read,
          saved,
          setState,
          stamp,
          threadFor,
        }),
        row,
      );
    }
    function show(row) {
      return showImpl(
        () => ({
          archKey,
          archList,
          clear,
          fitSeen,
          folder,
          forced,
          opened,
          openedList,
          read,
          remember,
          ruleStamp,
          ruleUnread,
          saved,
          select,
          setState,
          stamp,
          threadFor,
          unseen,
        }),
        row,
      );
    }
    function addEntry(list, entry, key, active, strict) {
      return addEntryImpl(
        () => ({ allConvos, archKey }),
        list,
        entry,
        key,
        active,
        strict,
      );
    }
    async function archive(t) {
      return archiveImpl(
        () => ({
          addEntry,
          archList,
          archivedKeys,
          back,
          entryFor,
          fail,
          panel,
          selected,
          setState,
          tell,
        }),
        t,
      );
    }
    async function unarchive(t) {
      return unarchiveImpl(() => ({ archKey, archList, fail, setState, tell }), t);
    }
    const entryFor = (t) =>
      t.key + "@" + t.newest + "#" + t.askSig + "#2:" + t.msgHashes.join(".");
    const mig = {};
    const upA = allConvos.filter((t) => t.legacyArchived);
    const deadA = allConvos.filter((t) => t.staleLegacy);
    const reopened = deadA.map((t) => t.key).filter((k) => !forced.includes(k));
    const room = Math.max(0, 100 - forced.length);
    const overflow = new Set(reopened.slice(room));
    if (reopened.length && room) mig.unread = [...reopened.slice(0, room), ...forced];
    if (upA.length || deadA.length)
      mig.archived = archList
        .map((e) => {
          const key = archKey(e);
          if (overflow.has(key)) return key + "@-1#r";
          if (deadA.some((t) => t.key === key)) return null;
          const t = upA.find((x) => x.key === key);
          return t ? entryFor(t) : e;
        })
        .filter(Boolean);
    const nextSkips = skipList
      .filter((e) => {
        const t = allConvos.find((x) => x.key === archKey(e));
        return (
          !t ||
          e === t.key + "@" + t.newest + "#" + t.askSig ||
          e === t.key + "@" + t.newest + "#" + t.legacySig
        );
      })
      .map((e) => {
        const t = allConvos.find((x) => x.key === archKey(e));
        return t && e === t.key + "@" + t.newest + "#" + t.legacySig
          ? t.key + "@" + t.newest + "#" + t.askSig
          : e;
      });
    if (
      nextSkips.length !== skipList.length ||
      nextSkips.some((e, i) => e !== skipList[i])
    )
      mig.skipped = nextSkips;
    migrate.current = mig;
    const clearPicks = () => {
      setPicked([]);
      anchor.current = null;
    };
    function togglePick(t, e) {
      return togglePickImpl(() => ({ anchor, panel, setPicked, viewKeys }), t, e);
    }
    function selectAll() {
      return selectAllImpl(() => ({
        anchor,
        pickedCount: viewPicked,
        setPicked,
        viewThreads,
      }));
    }
    function groupPick(list) {
      return groupPickImpl(() => ({ anchor, picked, setPicked }), list);
    }
    const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
    async function bulkArchive() {
      return bulkArchiveImpl(() => ({
        addEntry,
        allConvos,
        anchor,
        archKey,
        archList,
        archivedConvos,
        archivedKeys,
        entryFor,
        fail,
        pickedThreads,
        plural,
        setPicked,
        setState,
        tell,
      }));
    }
    async function bulkUnarchive() {
      return bulkUnarchiveImpl(() => ({
        archKey,
        archList,
        clearPicks,
        fail,
        pickedThreads,
        plural,
        setState,
        tell,
      }));
    }
    function bulkRead() {
      return bulkReadImpl(() => ({
        archKey,
        archList,
        cell,
        clearPicks,
        fitSeen,
        forced,
        openedList,
        pickedThreads,
        plural,
        read,
        saved,
        setState,
        stamp,
        tell,
        unseen,
      }));
    }
    function bulkUnread() {
      return bulkUnreadImpl(() => ({
        anchor,
        archKey,
        cell,
        fail,
        forced,
        opened,
        openedList,
        pickedThreads,
        plural,
        read,
        saved,
        setPicked,
        setState,
        stamp,
        tell,
      }));
    }
    async function bulkSkip() {
      return bulkSkipImpl(() => ({
        addEntry,
        anchor,
        fail,
        pickedThreads,
        plural,
        setPicked,
        setState,
        skipList,
        skippedKeys,
        tell,
      }));
    }
    const bulkBar = bulkBarImpl(() => ({
      act,
      bulkArchive,
      bulkRead,
      bulkSkip,
      bulkUnarchive,
      bulkUnread,
      clearPicks,
      folder,
      h,
      pickedCount,
      pickedThreads,
    }));
    const selectAllBar = selectAllBarImpl(() => ({
      button,
      h,
      pickedCount: viewPicked,
      selectAll,
      viewThreads,
    }));
    function start() {
      clear();
      create(true);
      edit(true);
    }
    const statusOn = !!status.data?.enabled;
    const statusPlace = places.length === 1 ? places[0] : null;
    function settleFocus(from) {
      const home = panel.current;
      if (!home) return;
      const live = (el) => !!el?.isConnected && el.getClientRects().length > 0;
      const sheet = home.querySelector(".navSheet");
      [
        sheet?.contains(from) ? null : from,
        home.querySelector(".narrowTop .navBtn"),
        home.querySelector(".layout > nav .navItemRow .more"),
        home,
      ]
        .find(live)
        ?.focus({ preventScroll: true });
    }
    function closeStatus() {
      const from = statusAt?.trigger;
      const held = document.activeElement?.closest?.(".statusMenu");
      setStatusAt(null);
      if (held) settleFocus(from);
    }
    async function sendStatus(words, from) {
      settleFocus(from || statusAt?.trigger);
      setStatusAt(null);
      if (popup === "nav") menu(null);
      let sent = false;
      try {
        sent = await intent("status", { text: words });
      } catch {}
      tell({
        text: sent ? words + " sent to " + cfg.agent + "." : "Could not send. Try again.",
      });
    }
    const statusRow = (sheet) =>
      statusRowImpl(() => ({
        agent: cfg.agent,
        button,
        expanded: !!statusAt && !!statusAt.sheet === sheet,
        h,
        icon,
        send: sendStatus,
        toggle: (e) => {
          if (statusAt) return setStatusAt(null);
          const at = (
            e.currentTarget.closest(".navItemRow") || e.currentTarget
          ).getBoundingClientRect();
          setStatusAt({
            x: at.left,
            y: at.top,
            sheet,
            trigger: e.currentTarget,
          });
        },
      }));
    const statusMenu = () =>
      statusAt && statusOn
        ? statusMenuImpl(() => ({
            button,
            h,
            icon,
            place: statusPlace
              ? { name: statusPlace, label: labelOf(statusPlace) }
              : null,
            projects: activeProjects,
            send: sendStatus,
          }))
        : null;
    const nav = (name, symbol, index, n, pressed, click, note) =>
      button(
        {
          className: index === 0 || index === 3 ? "nav inbox" : "nav",
          "aria-pressed": pressed ?? folder === index,
          onClick: click || (() => go(index)),
        },
        icon(symbol),
        name,
        n !== undefined &&
          count(
            n,
            note || (index === 0 ? "Unseen inbox messages" : "Unseen saved decisions"),
            !note,
          ),
      );
    const inboxOpen = cell.state.inbox_open ?? true;
    const treeRow = (id, name, type, n, pressed, patch) =>
      button(
        {
          key: id,
          className: "nav sub",
          "data-filter": id,
          "data-type": type || undefined,
          "aria-pressed": folder === 0 && pressed,
          onClick: () => setOptions(patch),
        },
        h("i", { className: "swatch" }),
        name,
        count(n, name + " threads", n > 0),
      );
    const stats = statsImpl(() => ({
      archivedRow,
      available,
      convos,
      labelOf,
      placeOf,
      projectNames,
    }));
    const activeProjects = stats.filter(
      (p) => p.attention || p.unread || places.includes(p.name),
    );
    const placeOnly = { quick: "all", types: [], unread: false, states: [] };
    const projectButtons = projectButtonsImpl(() => ({
      activeProjects,
      button,
      cell,
      count,
      countFor,
      placeOnly,
      places,
      stats,
      text,
      toggle,
    }));
    const cache = status.data?.cache;
    const live = !lanes.error && !board.error && !status.error && elapsed < 30;
    const expiry = cache?.expiresAt;
    const warm = cache?.warm && (!expiry || expiry > Date.now());
    const last = Number(
      lane?.lastActivityAt ||
        session?.updatedAt ||
        (lastTurn.current.id === lead ? lastTurn.current.time : 0),
    );
    const estimate = !last && expiry && cache?.ttlMs ? expiry - cache.ttlMs : 0;
    const since = last || estimate;
    const activity =
      working === null
        ? cfg.agent + " unavailable"
        : working
          ? cfg.agent + " working"
          : cfg.agent +
            " idle" +
            (since
              ? " · " +
                (estimate ? "~" : "") +
                (age(since) === "Now" ? "<1m" : age(since))
              : "");
    const remaining = warm && expiry ? Math.ceil((expiry - Date.now()) / 60000) : 0;
    const cacheLine =
      !cache || !live
        ? "Cache unavailable"
        : warm
          ? "Cache warm" + (remaining ? " " + remaining + "m" : "")
          : "Cache cold";
    const footer = () =>
      h(
        "div",
        { className: "health" },
        h("i", {
          className: "dot " + (!live ? "dot-off" : working ? "dot-on" : "dot-idle"),
          title: live ? "Updated " + elapsed + "s ago" : "Feed stale or offline",
          "aria-label": live ? "Feed connected" : "Feed offline",
        }),
        h(
          "span",
          { className: "short", title: activity + " · " + cacheLine },
          !live
            ? "Offline"
            : (working ? "Working" : "Idle") +
                (warm && remaining ? " · " + remaining + "m" : ""),
        ),
        h(
          "div",
          { className: "long" },
          live
            ? h(
                "span",
                {
                  title: working
                    ? cfg.agent + " is mid-turn"
                    : estimate
                      ? "Approximate idle time from the last prompt-cache renewal"
                      : "Time since the last observed " + cfg.agent + " turn",
                },
                activity,
              )
            : button({ onClick: () => refresh.current() }, "Offline · Retry"),
          h(
            "small",
            {
              title:
                cfg.agent +
                " prompt cache, separate from panel refresh" +
                (warm && expiry ? ". Expires at " + clock(expiry) : ""),
            },
            " · " +
              (!cache || !live
                ? "cache unavailable"
                : warm
                  ? "cache " + (remaining ? remaining + "m" : "warm")
                  : "cache cold"),
          ),
        ),
      );
    const railBody = (sheet) => [
      h(
        "div",
        { className: "treeHead" },
        button(
          {
            className: "twisty",
            "aria-label": inboxOpen ? "Collapse Inbox" : "Expand Inbox",
            "aria-expanded": inboxOpen,
            onClick: () => setState({ set: { inbox_open: !inboxOpen } }),
          },
          icon(inboxOpen ? "chevron-down" : "chevron-right"),
        ),
        nav("Inbox", "inbox", 0, unreadCount(), folder === 0 && !activeFilters, () =>
          setOptions({ ...defaults, sort }),
        ),
      ),
      (inboxOpen || sheet) &&
        h(
          "div",
          { className: "tree", role: "group", "aria-label": "Inbox filters" },
          treeRow(
            "unread",
            "Unread",
            null,
            countFor({ unread: true, types: [], quick: "all" }),
            onlyUnread && !types.length,
            { unread: !(onlyUnread && !types.length), types: [], quick: "all" },
          ),
          ["Question", "Review", "Blocker", "FYI"].map((type) => {
            const on = !onlyUnread && types.length === 1 && types[0] === type;
            return treeRow(
              "type:" + type,
              type === "Review" ? "Review request" : type,
              type,
              countFor({ types: [type], unread: false, quick: "all" }),
              on,
              { types: on ? [] : [type], unread: false, quick: "all" },
            );
          }),
        ),
      nav(
        "Archived",
        "archive",
        3,
        archivedConvos.length,
        undefined,
        undefined,
        "Archived threads",
      ),
      h(
        "div",
        { className: "projectList" },
        button(
          {
            className: "projectHeader",
            "aria-expanded": !!(cell.state.projects || sheet),
            onClick: () => setState({ set: { projects: !cell.state.projects } }),
          },
          icon(cell.state.projects || sheet ? "chevron-down" : "chevron-right"),
          "Projects",
        ),
        (cell.state.projects || sheet) && projectButtons,
        (cell.state.projects || sheet) &&
          activeProjects.length < stats.length &&
          button(
            {
              onClick: () =>
                setState({ set: { all_projects: !cell.state.all_projects } }),
            },
            cell.state.all_projects ? "Show active" : "Show all " + stats.length,
          ),
      ),
      h(
        "div",
        { className: "footNav" },
        statusOn && statusRow(sheet),
        cfg.rules && nav("Decisions", "diamond", 1, rules.filter(ruleUnread).length),
        nav("Settings", "sliders-horizontal", 2),
      ),
    ];
    const rail = h("nav", { "aria-label": "Folders" }, ...railBody(false), footer());
    const navSheet = h(
      "nav",
      { className: "navSheet", "aria-label": "Inbox menu" },
      ...railBody(true),
    );
    const here = [
      folder === 0 ? (activeFilters ? "Inbox · filtered" : "Inbox") : title,
    ][0];
    const narrowTop = narrowTopImpl(() => ({
      button,
      count,
      footer,
      h,
      here,
      icon,
      menu,
      navSheet,
      popup,
      trigger,
      unreadCount,
    }));
    const pins = cell.state.pins || [];
    const needList = threadsFor({ quick: "needs" }).sort((a, b) => a.time - b.time);
    const quickCount = Object.fromEntries(
      Object.keys(quickTest).map((id) => [
        id,
        countFor({ quick: id, unread: false, types: [] }),
      ]),
    );
    const onlyPlace = places.length === 1 ? places[0] : null;
    const filterChip = (filter, label, n, pressed, onClick, mark, alarm) =>
      button(
        {
          key: filter,
          className: "pill" + (alarm && n ? " alarm" : ""),
          "data-filter": filter,
          "aria-pressed": pressed,
          onClick,
        },
        mark && icon(mark),
        text(label),
        h("span", { className: "n" + (n ? "" : " zero") }, n),
      );
    const pill = (id, label) =>
      id === "all"
        ? filterChip(
            id,
            label,
            countFor({
              quick: "all",
              types: [],
              unread: false,
              states: [],
              query: "",
            }),
            !activeFilters,
            () => setOptions({ ...defaults, sort, places }),
          )
        : filterChip(
            id,
            label,
            quickCount[id],
            quick === id,
            () =>
              setOptions({
                quick: quick === id ? "all" : id,
                unread: false,
                types: [],
              }),
            null,
            id === "needs",
          );
    const placePill = (key, pinned) =>
      filterChip(
        "place:" + key,
        labelOf(key),
        countFor({ ...placeOnly, places: [key] }),
        onlyPlace === key,
        () =>
          setOptions(
            onlyPlace === key ? { places: [] } : { ...placeOnly, places: [key] },
          ),
        pinned && "pin",
      );
    const openOldest = (t) => {
      browse(0);
      show(t.head);
    };
    const chips = chipsImpl(() => ({
      available,
      button,
      countFor,
      h,
      icon,
      labelOf,
      onlyPlace,
      pill,
      pins,
      placeOf,
      placeOnly,
      placePill,
      projectNames,
      quickRef,
      setState,
      stats,
    }));
    const strip = stripImpl(() => ({
      button,
      h,
      needList,
      onlyPlace,
      openOldest,
      quick,
      quickCount,
      setOptions,
      stats,
      text,
    }));
    const topbar =
      cell.state.topbar === "strip"
        ? strip
        : h(
            "div",
            { className: "quickWrap" },
            chips,
            more && h("span", { className: "fade", "aria-hidden": "true" }, "›"),
          );
    const scopeInfo = {
      needs: ["Needs you", "threads waiting on your answer"],
      review: ["Files & PRs", "threads with a pull request, diff or screenshot"],
      tasks: ["Tasks", "threads tied to a board card"],
      running: ["Running", "threads with a lane working now"],
    }[quick];
    const scope = scopeImpl(() => ({
      folder,
      grouping,
      h,
      iconButton,
      labelOf,
      matchingThreads,
      onlyPlace,
      results,
      scopeInfo,
      setOptions,
      text,
    }));
    function item(r) {
      return itemImpl(
        () => ({
          active,
          button,
          cell,
          cfg,
          clock,
          folder,
          h,
          records,
          ruleUnread,
          selected,
          show,
          text,
          typeOf,
          unseen,
        }),
        r,
      );
    }
    function group(key, label, rows, defaultOpen = true) {
      return groupImpl(
        () => ({ button, cell, count, h, icon, optionsList, setState }),
        key,
        label,
        rows,
        defaultOpen,
      );
    }
    function threadItem(t) {
      return threadItemImpl(
        () => ({
          anchor,
          archive,
          bodyOf,
          button,
          cell,
          cfg,
          clock,
          h,
          icon,
          openThread,
          picked,
          pickedCount,
          senderOf,
          show,
          text,
          togglePick,
          unarchive,
          viewKeys,
        }),
        t,
      );
    }
    function archivedList() {
      return archivedListImpl(() => ({
        archivedConvos,
        bulkBar,
        h,
        selectAllBar,
        threadItem,
      }));
    }
    const folded = cell.state.fold || [];
    function threadSection(key, label, list, defaultOpen = true, selectable = true) {
      return threadSectionImpl(
        () => ({
          button,
          count,
          folded,
          groupPick,
          h,
          icon,
          picked,
          setState,
          threadItem,
        }),
        key,
        label,
        list,
        defaultOpen,
        selectable,
      );
    }
    const typesList = ["Blocker", "Question", "Review", "FYI"];
    const chip = (key, name) =>
      button(
        {
          key: key + name,
          onClick: () => toggle(key, name),
          "aria-label": "Remove " + name,
        },
        text(key === "places" ? "Project: " + labelOf(name) : "Type: " + name),
        icon("x"),
      );
    const filterMenu = (id, label, symbol, number = 0) =>
      button(
        {
          title: id === "sort" ? "Sort: " + sort : label,
          "aria-label": label,
          "aria-expanded": popup === id,
          onClick: (e) => togglePopover(id, e),
          "aria-haspopup": "dialog",
        },
        icon(symbol),
        h("span", null, label + (number ? " · " + number : "")),
        icon("chevron-down"),
      );
    const checkSet = (title, values, selected, onChange, show = (v) => v) =>
      h(
        "fieldset",
        null,
        h("legend", null, title),
        values.map((v, i) =>
          h(
            "label",
            { key: v },
            h("input", {
              type: "checkbox",
              checked: selected.includes(v),
              onChange: () => onChange(v, i),
            }),
            show(v),
          ),
        ),
      );
    const tools = toolsImpl(() => ({
      activeFilters,
      archKey,
      archList,
      available,
      bulkBar,
      button,
      checkSet,
      chip,
      closePopover,
      convos,
      defaults,
      filterMenu,
      fitSeen,
      forced,
      grouping,
      h,
      icon,
      iconButton,
      labelOf,
      lastOpened,
      markUnread,
      matchingThreads,
      menu,
      onlyUnread,
      openedList,
      pickedCount,
      places,
      popup,
      projectNames,
      query,
      read,
      results,
      saved,
      search,
      selected,
      setOptions,
      setState,
      sort,
      stamp,
      states,
      toggle,
      togglePopover,
      types,
      typesList,
      unseen,
      visible,
    }));
    const list =
      folder === 1 ? rules : activeFilters || sort !== "urgency" ? results : null;
    const optionsList = (name, rows) =>
      h("div", { role: "listbox", "aria-label": name }, rows.map(item));
    const settings = settingsImpl(() => ({
      actionMode,
      button,
      cell,
      cfg,
      h,
      icon,
      refresh,
      setState,
    }));
    const past =
      folder === 0 &&
      pastImpl(() => ({
        button,
        cfg,
        expand: (key) =>
          setPastOpen({
            query: options.query.trim(),
            keys: {
              ...(pastOpen.query === options.query.trim() ? pastOpen.keys : {}),
              [key]: true,
            },
          }),
        expanded: pastOpen.query === options.query.trim() ? pastOpen.keys : {},
        clock,
        context,
        h,
        item,
        labelOf,
        past: pastMatches({
          query: options.query,
          archived: archivedConvos,
          outbox,
          closed: lanes.data?.closed || [],
          sessions: cell.rows?.sessions || [],
          places: projectNames,
          labelOf,
        }),
        setOptions,
        threadItem,
      }));
    const threads = threadsImpl(() => ({
      past,
      allNeeds,
      archivedList,
      available,
      cell,
      cfg,
      completions,
      folder,
      group,
      grouping,
      h,
      history,
      list,
      normal,
      notices,
      optionsList,
      pickedCount,
      projects,
      quiet,
      scope,
      sending,
      settings,
      stateFor,
      summary,
      threadList,
      title,
      tools,
      types,
      unseen,
    }));
    function dropSplit(id) {
      return dropSplitImpl(() => ({ archKey, archList, skipList, splits }), id);
    }
    function conversation(r) {
      return conversationImpl(
        () => ({
          addSplit,
          bodyOf,
          button,
          clock,
          dropSplit,
          h,
          icon,
          senderOf,
          setState,
          show,
          splitAway,
          text,
          threadFor,
          typeOf,
          when,
        }),
        r,
      );
    }
    function threadLayout() {
      return threadLayoutImpl(() => ({ grouping, labelOf, matchingThreads, sort }));
    }
    function threadList() {
      return threadListImpl(() => ({
        activeFilters,
        h,
        projects,
        selectAllBar,
        threadLayout,
        threadSection,
      }));
    }
    function detail() {
      return detailImpl(() => ({
        act,
        addEntry,
        archive,
        attachment,
        available,
        back,
        busy,
        button,
        cell,
        cfg,
        clear,
        clock,
        compose,
        context,
        conversation,
        drafts,
        edit,
        editing,
        fail,
        failure,
        h,
        icon,
        iconButton,
        input,
        intent,
        lanes,
        lock,
        markUnread,
        menu,
        needList,
        outbox,
        pending,
        popup,
        preview,
        reader,
        records,
        select,
        selected,
        setState,
        show,
        skipList,
        skippedKeys,
        start,
        status,
        tell,
        text,
        threadFor,
        unarchive,
        visit,
        write,
      }));
    }
    const reading = !!(selected || compose);
    const view = cell.state.view || "inbox";
    const rowFor = (id) =>
      allConvos.flatMap((t) => t.messages).find((m) => m.id === id && !m.receipt);
    missingStale.current =
      !!todoMissing &&
      (!!rowFor(todoMissing) ||
        !todoGroups(lanes.data?.lanes).some((p) =>
          p.lanes.some((l) => l.id === todoMissing),
        ));
    return h(
      "div",
      { "data-mito-home": "", "data-view": view },
      h(
        "div",
        theme,
        h("style", null, threadStyle),
        switcherImpl(() => ({ h, icon, setState, view })),
        plansImpl(() => ({
          h,
          view,
          docs:
            cfg.addons?.includes("docs") && (view === "plans" || view === "handoffs")
              ? {
                  button,
                  copy: (text) => {
                    try {
                      navigator.clipboard.writeText(text);
                    } catch {}
                  },
                  hooks,
                  icon,
                  intent,
                  select: (value) => docsSel.set(view, value),
                  selection: docsSel.get(view),
                  spent: docsSel.spent,
                  snapshot: docsSnapshot(cell.rows?.docs),
                }
              : null,
        })),
        view === "todos" &&
          todosImpl(() => ({
            button,
            checkSet,
            closePopover,
            count,
            filterMenu,
            folded: cell.state.fold || [],
            h,
            icon,
            picked: todoPicked,
            popup,
            setPicked: setTodoPicked,
            toggleFold: (key, groups) => {
              const list = migrateFold(cell.state.fold || [], "todos", groups);
              setState({
                set: {
                  fold: list.includes(key)
                    ? list.filter((k) => k !== key)
                    : [...list, key],
                },
              });
            },
            error: lanes.error,
            lanes: lanes.data?.lanes,
            note:
              todoMissing && !rowFor(todoMissing)
                ? "This lane has no thread in the Inbox."
                : "",
            retry: () => refresh.current(),
            open: (id) => {
              const row = rowFor(id);
              if (!row) return setTodoMissing(id);
              setTodoMissing("");
              readerFocus.current = true;
              show(row);
              setState({ set: { view: "inbox" } });
            },
          })),
        h(
          "div",
          { className: "inboxView", hidden: view !== "inbox" },
          topbar,
          (lanes.error || board.error || errors > 0) &&
            h(
              "p",
              { role: "status" },
              lanes.error || board.error
                ? h(
                    "span",
                    null,
                    "Showing last known messages · " +
                      (lanes.error ? "lanes" : "board") +
                      " unavailable",
                    button({ onClick: () => refresh.current() }, "Retry"),
                  )
                : errors + " failed",
            ),
          note &&
            h(
              "p",
              { role: "status", className: "toast" },
              text(note.text),
              (note.list || note.undo) &&
                button(
                  {
                    onClick: () => {
                      if (note.undo) {
                        setState({ set: note.undo(cell.state) });
                        tell(null);
                        return;
                      }
                      setState({
                        set: {
                          [note.list]: [
                            ...(cell.state[note.list] || []).filter(
                              (e) => e !== note.entry,
                            ),
                            ...(note.evicted || []),
                          ].slice(0, CAP),
                        },
                      });
                      tell(null);
                    },
                  },
                  icon("undo-2"),
                  "Undo",
                ),
              iconButton("Dismiss", "x", () => tell(null)),
            ),
          failure &&
            !reading &&
            h("p", { role: "alert", className: "saveError" }, failure),
          h(
            "div",
            {
              className:
                "layout" +
                (reading ? " reading" : "") +
                (cell.state.layout === "Split" ? " split" : " focus"),
            },
            narrowTop,
            rail,
            threads,
            reading && detail(),
          ),
          statusMenu(),
        ),
      ),
    );
  };
