import { displayTitle } from "./util.mjs";

export function allConvosImpl(ctx) {
  const {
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
  } = ctx();
  return [...byThread.values()]
    .map((t) => {
      t.messages.sort((a, b) => when(b) - when(a) || urgency(a) - urgency(b));
      const own = t.messages.filter((m) => !m.receipt);
      const sending = t.messages.some((m) => m.receipt && !m.delivered);
      if (!own.length && !sending) return null;
      const base = own.length ? own : t.messages;
      const head = [...base].sort(
        (a, b) => urgency(a) - urgency(b) || when(b) - when(a),
      )[0];
      const first = base.at(-1);
      const title =
        displayTitle(cards.find((c) => t.key.endsWith("/" + c.id))?.title) ||
        displayTitle(own.find((m) => m.cardId)?.title) ||
        first.title ||
        first.question ||
        first.label;
      const triage = stateFor(head);
      const newest = Math.max(0, ...own.map(changedAt));
      const labelsOf = (m, legacy) =>
        legacy
          ? (m.choices || []).map((c) => c.label).join("/")
          : JSON.stringify((m.choices || []).map((c) => c.label));
      const sigFor = (legacy) =>
        hashOf(
          own
            .filter((m) => m.kind === 0 || m.kind === 1)
            .map((m) => m.key + "|" + labelsOf(m, legacy))
            .sort()
            .join("\n"),
        );
      const askSig = sigFor(false);
      const legacySig = sigFor(true);
      const hashesFor = (legacy) =>
        [
          ...new Set(
            own.map((m) =>
              hashOf(
                m.key +
                  "|" +
                  m.kind +
                  "|" +
                  (m.kind === 2 ? m.step?.text || "" : "") +
                  "|" +
                  labelsOf(m, legacy),
              ).slice(0, 5),
            ),
          ),
        ]
          .sort()
          .slice(0, 20);
      const msgHashes = hashesFor(false);
      const legacyHashes = hashesFor(true);
      const stored = archAt.get(t.key);
      const archived =
        stored !== undefined &&
        newest <= stored.at &&
        (stored.hashes
          ? (stored.v2 ? msgHashes : legacyHashes).every((h) => stored.hashes.has(h))
          : stored.sig === undefined ||
            stored.sig === askSig ||
            stored.sig === legacySig ||
            askSig === noAsk);
      const revived = stored !== undefined && !archived;
      const skippedNow = skipList.includes(t.key + "@" + newest + "#" + askSig);
      const legacySkipped =
        !skippedNow && skipList.includes(t.key + "@" + newest + "#" + legacySig);
      const skipped = skippedNow || legacySkipped;
      const legacyStamp =
        stored !== undefined &&
        stored.sig !== "r" &&
        stored.v2 !== true &&
        stored.sig !== undefined;
      const legacyArchived = archived && legacyStamp;
      const staleLegacy = revived && legacyStamp;
      return {
        ...t,
        archived,
        revived,
        skipped,
        legacySkipped,
        legacyArchived,
        staleLegacy,
        askSig,
        legacySig,
        msgHashes,
        head,
        title,
        project: head.project,
        subject: head.project + " · " + trimProject(title, head.project),
        time: when(t.messages[0]),
        type: typeOf(head),
        triage,
        needs: !triage && !skipped && (head.kind === 0 || head.kind === 1),
        sending,
        reply: t.messages.find((m) => m.receipt),
        running: own.some((m) => m.kind === 2),
        review: own.some((m) => m.links?.some((a) => a.type !== "Link")),
        task: own.some((m) => m.cardId),
        unread:
          !triage &&
          !archived &&
          (revived || forced.includes(t.key) || unreadSince(own, t.key)),
        newest,
        newestMark: markOf(own.filter((m) => changedAt(m) === newest)),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.time - a.time);
}

export function statsImpl(ctx) {
  const { archivedRow, available, convos, labelOf, placeOf, projectNames } = ctx();
  return projectNames
    .map((name) => {
      const rows = available.filter((r) => placeOf(r) === name && !archivedRow(r));
      return {
        name,
        label: labelOf(name),
        total: rows.length,
        unread: convos.filter((t) => t.place === name && t.unread).length,
        attention: rows.some((r) => !r.receipt && [0, 1, 2].includes(r.kind)),
        time: Math.max(0, ...rows.map((r) => r.sent || r.time || 0)),
      };
    })
    .sort((a, b) => b.time - a.time);
}
