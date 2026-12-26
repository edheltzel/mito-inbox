export function keysImpl(ctx, e) {
  const {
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
  } = ctx();
  const key = e.key.toLowerCase(),
    mod = e.metaKey || e.ctrlKey;
  if (
    e.isComposing ||
    e.altKey ||
    (e.target.matches("input[type=radio]") && key.startsWith("arrow"))
  )
    return;
  const root = panel.current,
    typing = e.target.matches("input:not([type=radio]),textarea,select");
  if (statusAt && !mod) {
    if (["j", "k", "arrowdown", "arrowup"].includes(key)) {
      const items = [...root.querySelectorAll(".statusMenu button")];
      const at = items.indexOf(e.target);
      const down = ["j", "arrowdown"].includes(key);
      const next = at < 0 ? (down ? 0 : items.length - 1) : at + (down ? 1 : -1);
      items[(next + items.length) % items.length]?.focus();
    } else if (key !== "escape") return;
    else closeStatus();
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (popup === "nav" && !typing && !mod) {
    if (["j", "k", "arrowdown", "arrowup"].includes(key)) {
      const items = [...root.querySelectorAll(".navSheet button")];
      const at = items.indexOf(e.target);
      const step = ["j", "arrowdown"].includes(key) ? 1 : -1;
      items[Math.max(0, Math.min(items.length - 1, at + step))]?.focus();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (key !== "escape") return;
  }
  if ((mod && key === "enter" && selected) || (mod && key === "enter" && compose)) {
    root.querySelector(".send:not(:disabled)")?.click();
  } else if (key === "escape") {
    if (attachment) preview(null);
    else if (popover || popup === "nav") closePopover();
    else if (popup) menu(null);
    else if (selected || compose) back();
    else if (pickedCount && !typing) clearPicks();
    else if (query) {
      keepPicks.current = pickedCount > 0;
      setOptions({ query: "" });
    } else return;
  } else if ((mod && key === "k") || (!mod && !typing && key === "/")) {
    go(0);
    requestAnimationFrame(() => search.current?.focus());
  } else if (typing || mod) return;
  else if (key === "?") {
    if (folder !== 0 || selected) {
      go(0);
    }
    trigger.current = e.target;
    menu(popup === "help" ? null : "help");
  } else if (["j", "k", "arrowdown", "arrowup"].includes(key)) {
    const rows = [...root.querySelectorAll(".mail")].filter(
      (n) => n.getClientRects().length,
    );
    if (!rows.length) return;
    const pos = rows.findIndex((n) => n === e.target);
    const start =
      pos >= 0 ? pos : rows.findIndex((n) => n.getAttribute("aria-selected") === "true");
    rows[
      Math.max(
        0,
        Math.min(rows.length - 1, start + (["j", "arrowdown"].includes(key) ? 1 : -1)),
      )
    ].focus();
  } else if (key === "u") {
    const focused =
      available.find((r) => r.key === e.target.dataset.key) ||
      convos.find((t) => t.key === e.target.dataset.key)?.head;
    markUnread(focused || selected || lastOpened);
  } else if (key === "r" && selected) {
    root.querySelector('[aria-label="Reply"]')?.click();
  } else if (/^[1-9]$/.test(key) && selected) {
    const q = e.target.closest(".question") || root.querySelector(".question");
    const option = q?.querySelectorAll("input[type=radio]")[Number(key) - 1];
    option?.click();
    option?.focus();
  } else if (key === "e") {
    const focusedRow = available.find(
      (r) => !r.receipt && r.key === e.target.dataset?.key,
    );
    const t =
      allConvos.find((x) => x.key === e.target.dataset?.key) ||
      (focusedRow && threadFor(focusedRow)) ||
      (selected && threadFor(selected));
    if (!t) return;
    if (t.archived) unarchive(t);
    else archive(t);
  } else if (key === "x") {
    const k =
      e.target.closest?.(".threadRow")?.querySelector(".mail")?.dataset.key ||
      e.target.dataset?.key;
    const t = viewThreads.find((x) => x.key === k);
    if (!t) return;
    togglePick(t, null);
  } else return;
  e.preventDefault();
  e.stopPropagation();
}
