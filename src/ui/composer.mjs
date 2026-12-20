import { triageKey } from "../util.mjs";

export async function retryImpl(ctx, old) {
  const { cell, cfg, fail, intent, lock, select, setState } = ctx();
  lock(true);
  try {
    const receipt = crypto.randomUUID();
    const sent = await intent(old.mode || "compose", {
      text: old.label,
      id: old.id,
      answer: old.body || old.answer,
      rule: old.rule || "",
      receipt,
      receiptLine: cfg.receipts ? "Receipt: " + receipt : "",
    });
    if (!sent) return fail("Could not resend. The reply is still here.");
    const fresh = { ...old, receipt, sent: Date.now() };
    for (const k of ["delivered", "reason"]) delete fresh[k];
    await setState({
      set: {
        history: (cell.state.history || []).map((a) =>
          a.receipt === old.receipt ? { ...a, receipt, sent: fresh.sent } : a,
        ),
      },
    });
    select(fresh);
  } finally {
    lock(false);
  }
}

export async function sendImpl(ctx) {
  const {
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
  } = ctx();
  if (disabled) return;
  lock(true);
  try {
    const receipt = crypto.randomUUID(),
      rule =
        cfg.rules && draft.remember
          ? "Remember this answer as a rule for " + r.project + "."
          : "";
    const direct = r.id && !compose,
      target = direct ? r.label || r.title : cfg.agent;
    const body =
      direct || compose
        ? answer
        : "Regarding " + r.project + " / " + (r.title || r.question) + ": " + answer;
    if (
      !(await intent(direct ? "reply" : "compose", {
        text: target,
        id: r.id,
        answer: body,
        rule,
        receipt,
        receiptLine: cfg.receipts ? "Receipt: " + receipt : "",
      }))
    )
      return fail("Could not send. Your draft is still here.");
    const entry = {
      receipt,
      mode: direct ? "reply" : "compose",
      id: r.id,
      body,
      rule,
      label: target,
      key: questions.length ? r.key : receipt,
      project: r.project,
      repo: r.repo,
      thread: threadFor(r)?.key,
      about: compose ? undefined : r.key,
      question: r.question || r.title,
      breadcrumb: r.breadcrumb || r.project,
      answer,
      sent: Date.now(),
    };
    const set = {
      history: [entry, ...(cell.state.history || [])].slice(0, 200),
    };
    if (cfg.rules && draft.remember)
      set.rules = [receipt, ...(cell.state.rules || [])].slice(0, 200);
    if (!(await setState({ set })))
      return fail(
        "Check " + cfg.agent + " before retrying. This reply could not be saved.",
      );
    cancel();
    select(entry);
  } catch {
    fail("Check " + cfg.agent + " before retrying. Delivery is unconfirmed.");
  } finally {
    lock(false);
  }
}

export async function triageImpl(ctx, action, until = 0) {
  const { back, fail, menu, r, records, setState } = ctx();
  const key = triageKey(r);
  const next = [...records.values()].filter((item) => item.key !== key);
  if (action) next.unshift({ key, action, until });
  if (!(await setState({ set: { triage: next.slice(0, 200) } })))
    return fail("Could not save that change. Try again.");
  menu(null);
  back();
}
