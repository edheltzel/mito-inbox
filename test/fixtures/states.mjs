const day = 86400000;
const now = Date.now();

export const v14 = {
  layout: "Focus",
  fold: ["earlier"],
  seen: ["lane:a:q@" + (now - day), "lane:b:q@" + (now - 2 * day)],
  history: [
    { receipt: "r1", label: "Atlas", key: "r1", project: "App", question: "Old", answer: "yes", sent: now - day },
  ],
  confirmed: ["r1"],
};

export const v15 = {
  ...v14,
  triage: [{ key: "App/work", action: "Done", until: 0 }],
  splits: ["lane-x", "msg:lane-y:q"],
  pins: ["/r/App"],
  opened: ["/r/App/work@" + (now - day) + "#abc", "/r/App/old@3"],
  unread: ["/r/App/work"],
};

export const v16 = {
  ...v15,
  archived: ["/r/App/arch@" + (now - day) + "#sig#abc.def"],
  skipped: ["/r/App/skip@" + (now - day) + "#sig"],
  actions: "both",
};
