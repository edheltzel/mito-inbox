export function evidenceImpl(ctx, a) {
  const { button, h, icon, preview, r, visit } = ctx();
  const local = a.type === "Screenshot" || a.type === "Diff";
  async function choose(event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    const image = a.type === "Screenshot";
    if (
      file.size > (image ? 10000000 : 1000000) ||
      (image && !/^image\/(png|jpeg|webp|gif)$/.test(file.type))
    )
      return preview({
        ...a,
        error: "Choose a supported image under 10 MB or a patch under 1 MB.",
      });
    const fileReader = new FileReader();
    fileReader.onload = () =>
      preview((old) =>
        old === a
          ? {
              ...a,
              local: file.name,
              error: null,
              [image ? "src" : "patch"]: fileReader.result,
            }
          : old,
      );
    fileReader.onerror = () =>
      preview((old) => (old === a ? { ...a, error: "Could not read this file." } : old));
    if (image) fileReader.readAsDataURL(file);
    else fileReader.readAsText(file);
  }
  const image = a.src || a.url;
  return h(
    "article",
    { className: "reader evidence" },
    h(
      "header",
      null,
      button(
        { onClick: () => preview(null), autoFocus: true },
        icon("arrow-left"),
        "Back to thread",
      ),
    ),
    h(
      "div",
      { className: "body" },
      h("h2", null, a.title),
      h(
        "small",
        null,
        [a.type, a.state, a.version, r.project, r.branch].filter(Boolean).join(" · "),
      ),
      a.pr && h("p", null, a.body || r.context || r.title),
      a.type === "Screenshot" &&
        image &&
        !a.error &&
        h("img", {
          src: image,
          alt: a.title,
          referrerPolicy: "no-referrer",
          onError: () =>
            preview((old) =>
              old === a
                ? {
                    ...a,
                    error: "This image cannot be displayed here. Choose a local copy.",
                  }
                : old,
            ),
        }),
      a.patch &&
        h(
          "pre",
          null,
          String(a.patch)
            .split("\n")
            .map((line, i) =>
              h(
                "div",
                {
                  key: i,
                  className: line.startsWith("+")
                    ? "added"
                    : line.startsWith("-")
                      ? "removed"
                      : "",
                },
                line || " ",
              ),
            ),
        ),
      a.error && h("p", { role: "alert" }, a.error),
      a.local && h("small", null, "Local copy: " + a.local),
      local &&
        !a.local &&
        !a.patch &&
        (!image || a.error || a.type === "Diff") &&
        h(
          "label",
          null,
          "Choose a local copy",
          h("input", {
            type: "file",
            accept:
              a.type === "Screenshot"
                ? "image/png,image/jpeg,image/webp,image/gif"
                : ".patch,.diff",
            onChange: choose,
          }),
        ),
      a.url &&
        button({ onClick: () => visit(a.url) }, icon("external-link"), "Open original"),
    ),
  );
}
