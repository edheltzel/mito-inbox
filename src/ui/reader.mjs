import { name, snoozeUntil, triageKey } from "../util.mjs";
import { stepLine } from "../steps.mjs";
import { evidenceImpl } from "./evidence-view.mjs";
import { questionImpl } from "./question.mjs";
import { retryImpl, sendImpl, triageImpl } from "./composer.mjs";

export function conversationImpl(ctx, r) {
  const {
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
  } = ctx();
  const t = threadFor(r);
  const ownSplit = t && t.key.split("/split:")[1];
  if (!t || (t.messages.length < 2 && !splitAway.has(t.key) && !ownSplit)) return null;
  const same = (m) =>
    r.receipt ? m.receipt === r.receipt : !m.receipt && m.key === r.key;
  return h(
    "section",
    { className: "conversation", "aria-label": "Messages in this thread" },
    h("h3", null, "In this thread · " + t.messages.length),
    ownSplit &&
      h(
        "p",
        { key: "own", className: "split" },
        icon("split"),
        text(
          ownSplit.startsWith("msg:")
            ? "Split out as its own thread"
            : "This lane was split into its own thread",
        ),
        button(
          {
            onClick: () => setState({ set: dropSplit(ownSplit) }),
          },
          "Rejoin",
        ),
      ),
    [...(splitAway.get(t.key) || [])].map(([id, label]) =>
      h(
        "p",
        { key: "split:" + id, className: "split" },
        icon("split"),
        text(label + " moved to its own thread"),
        button(
          {
            onClick: () => setState({ set: dropSplit(id) }),
          },
          "Rejoin",
        ),
      ),
    ),
    t.messages.map((m) =>
      h(
        "div",
        {
          key: m.receipt || m.key,
          className: "message" + (same(m) ? " current" : ""),
          "data-type": typeOf(m),
        },
        h(
          "header",
          null,
          h("b", null, senderOf(m)),
          !m.receipt && text(typeOf(m), "type"),
          h("time", null, clock(when(m))),
          !same(m) && button({ onClick: () => show(m) }, "Open"),
          !m.receipt &&
            t.messages.some((o) => !o.receipt && (o.id || o.key) !== (m.id || m.key)) &&
            button(
              {
                title: "Move this work's messages to a thread of their own",
                onClick: () => setState({ set: { splits: addSplit(m.id || m.key) } }),
              },
              "Split lane",
            ),
          !m.receipt &&
            t.messages.filter((o) => !o.receipt).length > 1 &&
            button(
              {
                title: "Move only this message to a thread of its own",
                onClick: () => setState({ set: { splits: addSplit("msg:" + m.key) } }),
              },
              "Split into own thread",
            ),
        ),
        h("p", null, bodyOf(m)),
      ),
    ),
  );
}

export function detailImpl(ctx) {
  const {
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
  } = ctx();
  const r = compose
    ? {
        key: "new",
        project: name(context?.workspace),
        title: "New message",
        label: cfg.agent,
      }
    : outbox.find((a) => a.receipt === selected.receipt) || selected;
  const current = pending.find((a) => a.key === r.key);
  const questions = !r.receipt && (r.kind === 0 || r.kind === 1) ? r.questions : [];
  const shape = JSON.stringify(
    questions.map((q) => [q.question, q.choices.map((c) => c.label)]),
  );
  const stored = drafts[r.key];
  const draft =
    stored && (!stored.shape || stored.shape === shape)
      ? stored
      : { picks: {}, notes: {}, text: "", times: {} };
  const update = (patch) =>
    write((prev) => ({ ...prev, [r.key]: { ...draft, shape, ...patch } }));
  const picks = Object.values(draft.picks).filter(Boolean).length;
  const notes = Object.values(draft.notes).filter((s) => s.trim()).length;
  const composeText = (choices, comments) =>
    questions
      .map((q, i) => [choices[i], comments[i]?.trim()].filter(Boolean).join(". "))
      .map((value, i) =>
        value && questions.length > 1 ? questions[i].question + " " + value : value,
      )
      .filter(Boolean)
      .join("\n");
  function change(i, choice, note) {
    const choices = { ...draft.picks, [i]: choice },
      comments = { ...draft.notes, [i]: note || "" };
    const before = composeText(draft.picks, draft.notes),
      after = composeText(choices, comments);
    const extra =
      before && draft.text.startsWith(before)
        ? draft.text.slice(before.length).trimStart()
        : "";
    update({
      picks: choices,
      notes: comments,
      text: [after, extra].filter(Boolean).join("\n"),
      times: { ...draft.times, [i]: Date.now() },
    });
  }
  const answer = draft.text.trim();
  const closed =
    questions.length > 0 &&
    (!current ||
      current.context !== r.context ||
      JSON.stringify(current.questions) !== JSON.stringify(questions));
  const disabled =
    busy ||
    !answer ||
    answer.length > 2000 ||
    closed ||
    !status.data?.enabled ||
    lanes.error;
  function focus() {
    edit(true);
    requestAnimationFrame(() => input.current?.focus());
  }
  function cancel() {
    write((prev) => ({ ...prev, [r.key]: undefined }));
    fail("");
    edit(false);
    if (compose) clear();
  }
  async function retry(old) {
    return retryImpl(() => ({ cell, cfg, fail, intent, lock, select, setState }), old);
  }
  async function send() {
    return sendImpl(() => ({
      answer,
      cancel,
      cell,
      cfg,
      compose,
      disabled,
      draft,
      fail,
      intent,
      lock,
      questions,
      r,
      select,
      setState,
      threadFor,
    }));
  }
  async function skip() {
    const t = threadFor(r);
    if (!t) return;
    const entry = t.key + "@" + t.newest + "#" + t.askSig;
    const next = needList.find((x) => x.key !== t.key);
    const {
      next: skippedNext,
      evicted,
      full,
    } = addEntry(skipList, entry, t.key, skippedKeys);
    if (full) return fail("The skip list is full. Undo an older skip first.");
    const saved = await setState({ set: { skipped: skippedNext } });
    if (!saved) return fail("Could not skip. Try again.");
    tell({
      text: "Skipped “" + t.title + "”. It stays in your Inbox, out of Needs you.",
      list: "skipped",
      entry,
      evicted,
    });
    if (next) show(next.head);
    else back();
  }
  function question(q, i) {
    return questionImpl(
      () => ({
        button,
        cfg,
        change,
        clock,
        draft,
        focus,
        h,
        questions,
        r,
        skip,
        text,
        update,
      }),
      q,
      i,
    );
  }
  const record = records.get(triageKey(r));
  async function triage(action, until = 0) {
    return triageImpl(() => ({ back, fail, menu, r, records, setState }), action, until);
  }
  const actions =
    popup === "triage" &&
    h(
      "div",
      { className: "sheet triage", "aria-label": "Thread actions" },
      record &&
        button({ onClick: () => triage(null) }, icon("undo-2"), "Return to inbox"),
      button(
        { onClick: () => triage("Snoozed", snoozeUntil(false)) },
        icon("clock"),
        "Snooze · Later today",
      ),
      button(
        { onClick: () => triage("Snoozed", snoozeUntil(true)) },
        icon("calendar"),
        "Snooze · Tomorrow at 9",
      ),
      button({ onClick: () => triage("Muted") }, icon("bell-off"), "Mute"),
      button({ onClick: () => triage("Done") }, icon("check"), "Done with message"),
      h("small", null, "Only affects your inbox. The lane keeps its current status."),
    );
  function evidence(a) {
    return evidenceImpl(() => ({ button, h, icon, preview, r, visit }), a);
  }
  if (attachment) return evidence(attachment);
  const links = r.links || [];
  const composer = questions.length || compose || editing;
  const senderLine = [
    r.label || r.title,
    r.model?.split("/").pop(),
    r.branch && "Branch: " + r.branch,
    r.tree && "Worktree: " + r.tree,
  ]
    .filter(Boolean)
    .join(" · ");
  const sender =
    !compose &&
    h(
      "details",
      { className: "details" },
      h("summary", null, icon("chevron-right"), text("Details · " + senderLine)),
      h(
        "div",
        { className: "sender" },
        icon("bot"),
        h(
          "div",
          null,
          h("b", null, r.label || r.title),
          " in " + r.project,
          h(
            "small",
            { title: r.checkout },
            [
              r.model?.split("/").pop(),
              r.branch && "Branch: " + r.branch,
              r.tree && "Worktree: " + r.tree,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
          h(
            "small",
            null,
            "to you" +
              (links.length
                ? " · " + links.length + " attachment" + (links.length === 1 ? "" : "s")
                : ""),
          ),
        ),
        h("time", null, clock(r.sent || r.time)),
        iconButton("Reply", "reply", focus),
      ),
    );
  const fresh = closed ? pending.find((a) => a.id && a.id === r.id) : null;
  const reopen = () => (fresh ? show(fresh) : back());
  return h(
    "article",
    { className: "reader" },
    h(
      "header",
      null,
      button({ onClick: back, autoFocus: true }, icon("arrow-left"), "Back"),
      !compose &&
        !r.receipt &&
        threadFor(r) &&
        (threadFor(r).archived
          ? act("Move to Inbox", "inbox", () => unarchive(threadFor(r)), {
              aria: "Move thread to Inbox",
              title: "Move to Inbox (E)",
            })
          : act("Archive", "archive", () => archive(threadFor(r)), {
              aria: "Archive thread",
              title: "Archive thread (E). Nothing is deleted.",
              kbd: "E",
            })),
      !compose && !r.receipt && act("Mark unread", "mail", () => markUnread(r)),
      !compose &&
        !r.receipt &&
        threadFor(r)?.needs &&
        act("Skip", "skip-forward", skip, {
          title: "Skip for now: hides this from Needs you until it changes",
        }),
      !compose &&
        !r.receipt &&
        iconButton("Thread actions", "ellipsis", () =>
          menu(popup === "triage" ? null : "triage"),
        ),
    ),
    h(
      "div",
      { className: "body", ref: reader },
      actions,
      h("h2", null, (!compose && threadFor(r)?.subject) || r.title || r.question),
      questions.map(question),
      r.breadcrumb && h("p", { className: "crumb" }, r.breadcrumb),
      r.receipt
        ? h(
            "div",
            null,
            h(
              "p",
              { role: "status" },
              r.delivered
                ? (cfg.receipts ? "Delivered to " : "Sent to ") + r.label
                : r.reason != null
                  ? "Failed" + (r.reason ? ": " + r.reason : "")
                  : "Sending… waiting for " + cfg.agent + " to confirm delivery",
            ),
            h("p", null, r.answer),
            !r.delivered &&
              r.reason != null &&
              button(
                { disabled: busy, onClick: () => retry(r) },
                icon("refresh-cw"),
                "Retry",
              ),
          )
        : h(
            "p",
            { className: "ctx" },
            r.kind === 2
              ? stepLine(available.find((a) => a.id === r.id && a.kind === 2) || r)
              : r.context,
          ),
      links.length > 0 &&
        h(
          "div",
          { className: "attachments" },
          links.map((a, i) =>
            button(
              {
                key: i,
                title: a.title,
                onClick: () => (a.type === "Link" ? visit(a.url) : preview(a)),
              },
              icon(
                a.type === "Screenshot"
                  ? "image"
                  : a.pr
                    ? "git-pull-request"
                    : "file-diff",
              ),
              h(
                "span",
                null,
                text(a.title),
                h("small", null, [a.type, a.version].filter(Boolean).join(" · ")),
              ),
              a.type === "Link" ? "Open original" : "Open",
            ),
          ),
        ),
      sender,
      !compose && conversation(r),
    ),
    h(
      "div",
      { className: "reply" },
      composer &&
        h(
          "div",
          null,
          h("small", null, "Reply to " + (r.label || r.title) + " in " + r.project),
          h(
            "div",
            { className: "draft" },
            h("textarea", {
              ref: input,
              maxLength: 2000,
              rows: 2,
              "aria-label": "Your reply",
              value: draft.text,
              placeholder: "Write a reply…",
              onInput: (e) => {
                const generated = composeText(draft.picks, draft.notes);
                update(
                  generated && !e.target.value.startsWith(generated)
                    ? { text: e.target.value, picks: {}, notes: {}, times: {} }
                    : { text: e.target.value },
                );
              },
            }),
            h(
              "div",
              { className: "counters" },
              picks > 0 &&
                text("✓ " + picks + " pick" + (picks === 1 ? "" : "s"), "chip"),
              notes > 0 && text(notes + " note" + (notes === 1 ? "" : "s"), "chip"),
              answer && text("Draft", "chip"),
              cfg.rules &&
                h(
                  "label",
                  null,
                  h("input", {
                    type: "checkbox",
                    checked: !!draft.remember,
                    onChange: (e) => update({ remember: e.target.checked }),
                  }),
                  "Remember as a rule",
                ),
            ),
          ),
        ),
      (failure || closed || answer.length > 2000) &&
        h(
          "div",
          { className: "notice" },
          h(
            "p",
            { role: "alert" },
            failure ||
              (closed
                ? "The question changed. Reopen it before sending."
                : "Shorten your reply to 2,000 characters."),
          ),
          closed &&
            !failure &&
            button(
              { onClick: reopen },
              icon(fresh ? "refresh-cw" : "arrow-left"),
              fresh ? "Reopen" : "Back to inbox",
            ),
        ),
      h(
        "footer",
        null,
        composer
          ? button(
              {
                className: "send",
                disabled: !!disabled,
                "aria-busy": busy,
                title: !answer
                  ? "Pick an option or write a reply"
                  : closed
                    ? "Reopen this changed question"
                    : "Send reply",
                onClick: send,
              },
              icon("send"),
              busy ? "Sending…" : "Send",
            )
          : button({ onClick: focus }, icon("reply"), "Reply"),
        composer && button({ onClick: cancel }, "Cancel"),
        !compose && button({ onClick: start }, icon("square-pen"), "New message"),
      ),
    ),
  );
}
