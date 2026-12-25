import { labels, root, name, today, plain, displayTitle } from "./util.mjs";
import { DEFAULT_AGENT } from "./config.mjs";
import { stepFor } from "./steps.mjs";
import { evidenceFor } from "./evidence.mjs";

export function message(l, card, project, title, kind, time) {
  const fields = {};
  const questions = [];
  for (const line of (card?.note || "").split(/\r?\n/)) {
    const match = line.match(
      /^(Breadcrumb|Context|Question|Choices|Recommend|Lane):\s*(.*)$/i,
    );
    if (!match) continue;
    const field = match[1].toLowerCase(),
      value = match[2].trim();
    if (field === "question" && value) questions.push({ question: value, choices: [] });
    const last = questions.at(-1);
    if (last && field === "choices")
      last.choices = value.split(/\s*\|\s*/).map((label) => ({ label }));
    if (last && field === "recommend") last.recommend = value;
    if (value) fields[field] ??= value;
  }
  const ask = l.ask;
  const brief = ask?.brief || l.brief;
  const words = (text) =>
    plain(text)
      .replace(/(?:id|dep):([\w-]+)/g, (_, tag) => tag.replaceAll("-", " "))
      .replace(/\+(\w+)/g, "$1");
  const task = words(
    l.todoNow?.text ||
      plain(l.todoNow) ||
      l.todos?.find((t) => t.state === "doing" || t.state === "in_progress")?.text,
  );
  const feature = words(l.pulls?.[0]?.title || l.about || l.label);
  const question = plain(ask?.question) || plain(ask) || fields.question || "";
  const trail = fields.breadcrumb?.split(/\s*›\s*/) || [project, feature, task || title];
  if (trail.length < 3) trail.push(task || title);
  const breadcrumb = [
    ...new Set(trail.filter((t) => t && !/^(?:phase|task)\s*#?\d+$/i.test(t))),
  ].join(" › ");
  const context =
    brief?.context?.join?.(" ") ||
    fields.context ||
    [
      feature,
      task,
      ask ? "Waiting for your reply." : "Work paused. Choose what happens next.",
    ]
      .filter(Boolean)
      .join(" ");
  const options = brief?.choices || ask?.options || fields.choices?.split(/\s*\|\s*/);
  const choices = (Array.isArray(options) ? options : [])
    .map((c) => (typeof c === "string" ? { label: c } : c))
    .filter((c) => c.label);
  const recommend = brief?.recommend?.label || fields.recommend;
  project = fields.breadcrumb?.split(/\s*›\s*/)[0]?.replace(/ \(.*\)$/g, "") || project;
  const key = [l.tabId, ask?.askId || card?.id || time, question].join(":");
  const links = evidenceFor(l, card);
  const review = /review changes|unsaved|uncommitted|approve|ready for review/i.test(
    title + " " + question,
  );
  return {
    links,
    repo: root(l.checkout || card?.checkout),
    askId: ask?.askId,
    cardId: card?.id,
    checkout: l.checkout || card?.checkout,
    model: l.observedModelId || l.modelId,
    step: kind === 2 ? stepFor(l) : null,
    questions:
      !ask && questions.length > 1
        ? questions
        : [
            {
              question: question || title,
              choices,
              recommend,
              why: brief?.recommend?.why,
            },
          ],
    held:
      (l.todos || []).filter((t) => t.state === "blocked").length ||
      (card?.column === "blocked" ? l.tasksOpen : 0),
    review,
    changed: card?.updatedAt || time,
    holding: task || title,
    key,
    id: l.tabId,
    label: l.label || title,
    title,
    project,
    kind,
    time,
    question,
    breadcrumb,
    context,
    choices,
    recommend,
    why: brief?.recommend?.why,
  };
}

export function collect(
  { lanes, projects = [], closed = [] },
  cards,
  agent = DEFAULT_AGENT,
  { showFailures = false } = {},
) {
  const groups = new Map();
  const executions = new Map([...closed, ...lanes].map((l) => [l.tabId, l]));
  function identify(row) {
    const source = executions.get(row.id);
    const path = source?.checkout || row.checkout;
    const project = projects.find((p) => p.checkout === root(path));
    const worktree = source?.worktree || project?.worktrees?.find((w) => w.path === path);
    row.branch = worktree?.branch || (project?.checkout === path ? project.branch : null);
    row.tree = worktree?.name || path?.split("/").pop();
    row.checkout = path;
    row.repo = root(path) || row.repo || "";
    row.model = source?.observedModelId || source?.modelId || row.model;
    return row;
  }

  const project = (path) => {
    const key = root(path);
    if (!groups.has(key)) groups.set(key, { key, title: name(key), rows: [], time: 0 });
    return groups.get(key);
  };
  for (const p of projects) project(p.checkout);
  const buckets = labels.map(() => []);
  const stopped = new Set(
    [...closed, ...lanes]
      .filter((l) => l.outcome?.kind === "stopped")
      .map((l) => l.tabId),
  );
  const asks = (c) =>
    c?.column === "blocked" && /^Question:[ \t]*\S/im.test(c.note || "");
  const linked = new Map();
  for (const c of cards)
    for (const id of [
      c.laneTabId,
      ...Array.from((c.note || "").matchAll(/^Lane: *(\S+)/gim), (m) => m[1]),
    ])
      if (id && (!linked.has(id) || (!asks(linked.get(id)) && asks(c))))
        linked.set(id, c);
  const active = new Set();
  const finished = new Map();
  let errors = 0;
  for (const l of lanes) {
    const p = project(l.checkout);
    const card = linked.get(l.tabId);
    const title = displayTitle(card?.title) || displayTitle(l.label);
    const line = plain(l.outcome?.line);
    const reason =
      plain(l.ask?.question) ||
      plain(l.waitLine) ||
      plain(l.waitingOn) ||
      plain(l.lastError);
    const error = l.phase === "failed" || l.group === "failed" || !!l.lastError;
    const cardQuestion =
      card?.column === "blocked" && /^Question:[ \t]*\S/im.test(card.note || "");
    const human =
      /publish|publication|sign.in|authenticat|permission|approval|credential/i.test(
        reason + " " + line,
      );
    const kind =
      l.ask && card?.column !== "done"
        ? 0
        : cardQuestion
          ? l.phase === "running" || human
            ? 0
            : 1
          : l.phase === "running"
            ? 2
            : l.group === "done"
              ? 3
              : -1;
    const time = l.lastActivityAt || 0;
    const row = message(l, card, p.title, title || p.title, kind, time);
    if (
      showFailures &&
      kind === -1 &&
      !l.archived &&
      (error || l.outcome?.kind === "stopped")
    ) {
      row.fyi = true;
      row.changed = l.outcome?.at || time;
      row.context =
        line || plain(l.lastError) || (error ? "The lane failed." : "The lane stopped.");
      if (error) errors++;
    }
    p.time = Math.max(p.time, time);
    if (!l.archived) p.rows.push(row);
    const key = p.key + "/" + (title || l.tabId || time);
    if (!title && kind === 3) row.completionKey = key;
    if (
      kind === 3 &&
      l.outcome?.kind === "done" &&
      !stopped.has(l.tabId) &&
      today(l.outcome.at || time)
    )
      finished.set(key, row);
    if (kind >= 0 && kind < 3 && !l.archived) {
      active.add(key);
      if (displayTitle(l.label)) active.add(p.key + "/" + displayTitle(l.label));
      buckets[kind].push(row);
      if (error) errors++;
    }
  }
  for (const card of cards) {
    if (card.column !== "blocked" || !/^Question:[ \t]*\S/im.test(card.note || ""))
      continue;
    const id = card.laneTabId || card.note.match(/^Lane: *(.+)$/im)?.[1]?.trim();
    if (
      !id ||
      closed.some((l) => l.tabId === id) ||
      (linked.get(id) === card && lanes.some((l) => l.tabId === id && !l.archived))
    )
      continue;
    const p = project(card.checkout);
    const row = message({ tabId: id }, card, p.title, card.title, 1, card.updatedAt);
    buckets[1].push(row);
    p.rows.push(row);
    p.time = Math.max(p.time, row.time);
  }
  for (const l of closed) {
    if (
      l.outcome?.kind !== "done" ||
      !today(l.outcome.at || l.lastActivityAt) ||
      l.tasksOpen ||
      l.unfinished?.length
    )
      continue;
    const p = project(l.checkout);
    const title = displayTitle(linked.get(l.tabId)?.title) || displayTitle(l.label);
    const time = l.outcome.at || l.lastActivityAt;
    const key = p.key + "/" + (title || l.tabId || time);
    p.time = Math.max(p.time, time);
    finished.set(key, {
      completionKey: title ? undefined : key,
      title: title || p.title,
      id: l.tabId,
      label: displayTitle(l.label) || title || p.title,
      context: l.outcome.line,
      project: p.title,
      time,
    });
  }
  for (const c of cards) {
    if (
      (stopped.has(c.laneTabId) && !/^Completed:\s+\S/im.test(c.note || "")) ||
      c.column !== "done" ||
      (c.auto &&
        !c.shipped &&
        !/^Completed:\s+\S/im.test(c.note || "") &&
        executions.get(c.laneTabId)?.outcome?.kind !== "done") ||
      !today(c.updatedAt)
    )
      continue;
    const p = project(c.checkout);
    p.time = Math.max(p.time, c.updatedAt);
    const priorLane = executions.get(c.laneTabId);
    const title = displayTitle(c.title) || displayTitle(priorLane?.label);
    const key = p.key + "/" + (title || c.laneTabId || c.id || c.updatedAt);
    const prior = finished.get(key);
    const row = message(
      { tabId: c.laneTabId, label: prior?.label },
      c,
      p.title,
      title || p.title,
      3,
      c.updatedAt,
    );
    finished.set(key, {
      ...row,
      completionKey: title ? undefined : key,
      context:
        c.shipped ||
        c.note?.match(/^Completed: *(.+)$/im)?.[1] ||
        prior?.context ||
        "This work is finished.",
    });
  }
  const notices = [];
  for (const card of cards) {
    const times = new Map();
    for (const m of (card.note || "").matchAll(
      /^Notice:[ \t]*(\d{4}-\d\d-\d\dT\S+)[ \t]+(.+)$/gim,
    )) {
      const at = Date.parse(m[1]);
      if (!at) continue;
      const seen = (times.get(m[1]) || 0) + 1;
      times.set(m[1], seen);
      const [head, ...rest] = m[2].split(/\s+[—–]\s+/);
      const p = project(card.checkout);
      const row = {
        key: "notice:" + card.id + ":" + m[1] + (seen > 1 ? ":" + seen : ""),
        notice: true,
        kind: 4,
        id: card.laneTabId,
        cardId: card.id,
        checkout: card.checkout,
        repo: root(card.checkout),
        project: p.title,
        label: agent,
        title: displayTitle(card.title) || p.title,
        question: plain(head),
        context: plain(rest.join(" — ")) || plain(head),
        links: evidenceFor({}, { note: m[2] }),
        questions: [],
        time: at,
        changed: at,
      };
      notices.push(row);
      p.rows.push(row);
      p.time = Math.max(p.time, at);
    }
  }
  for (const [key, row] of finished) if (!active.has(key)) buckets[3].push(row);
  for (const row of new Set([
    ...buckets.flat(),
    ...[...groups.values()].flatMap((p) => p.rows),
  ]))
    identify(row);
  buckets[3].sort((a, b) => b.time - a.time);
  return {
    buckets,
    errors,
    notices,
    projects: [...groups.values()].sort((a, b) => b.time - a.time),
  };
}
