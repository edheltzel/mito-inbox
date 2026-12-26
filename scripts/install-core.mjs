import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const KNOWN = ["todo", "docs", "muse"];
const HELPER_FILE = "mito-inbox-helper.mjs";

export function install(args, { edSource = "dist/ed" } = {}) {
  const flag = (name) => args.includes(name);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const stop = (message) => {
    throw new Error(message);
  };

  const withIndex = args.indexOf("--with");
  if (withIndex !== args.lastIndexOf("--with"))
    stop("--with is given once: --with todo,docs");
  const withValue = withIndex === -1 ? null : args[withIndex + 1];
  if (withIndex !== -1 && (withValue === undefined || withValue.startsWith("--")))
    stop("--with needs add-on names: " + KNOWN.join(", "));
  const ed = flag("--ed") || withValue !== null;
  const names = withValue === null ? [] : withValue.split(",");
  for (const name of names)
    if (!KNOWN.includes(name))
      stop("unknown add-on '" + name + "'. Known: " + KNOWN.join(", "));
  if (new Set(names).size !== names.length)
    stop("--with lists an add-on twice: " + withValue);
  if (names.includes("muse") && !names.includes("docs"))
    stop("add-on 'muse' needs 'docs': use --with docs,muse");

  const dir = value("--dir") || join(homedir(), ".empryo", "morphs");
  const source = ed ? edSource : ".";
  const required = [
    "mito-home.mjs",
    ...(ed ? ["manifest.json"] : []),
    ...(names.length ? [HELPER_FILE] : []),
  ];
  for (const file of required)
    if (!existsSync(join(source, file)))
      stop(join(source, file) + " is missing: run npm run build");

  const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
  if (flag("--mito-mode"))
    for (const name of ["BOARD_NOTES", "RECEIPTS", "RULES"])
      manifest.vars[name].default = "on";

  const preset = ed
    ? JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"))
    : null;
  if (preset) {
    manifest.state.show_failures ??= true;
    manifest.vars[preset.var.name] = {
      label: preset.var.label,
      hint: preset.var.hint,
      default: names.length ? names.join(",") : "none",
    };
    if (names.length) {
      manifest.helper = {
        run: [preset.helper.runner, HELPER_FILE, ...names].join(" "),
        port: preset.helper.port,
        hint: preset.helper.hint,
      };
      for (const name of names) manifest.pulses.push(...preset.addons[name].pulses);
    }
  }

  const files = [
    ["mito-home.mjs", readFileSync(join(source, "mito-home.mjs"))],
    ...(names.length ? [[HELPER_FILE, readFileSync(join(source, HELPER_FILE))]] : []),
    ["mito-home.json", JSON.stringify(manifest, null, 2) + "\n"],
  ];

  mkdirSync(dir, { recursive: true });
  const staged = files.map(([name, data]) => [
    join(dir, name),
    join(dir, name + ".tmp-" + process.pid),
    data,
  ]);
  try {
    for (const [, temp, data] of staged) writeFileSync(temp, data);
  } catch (error) {
    for (const [, temp] of staged) rmSync(temp, { force: true });
    throw error;
  }
  for (const [target, temp] of staged) renameSync(temp, target);
  if (!names.length) rmSync(join(dir, HELPER_FILE), { force: true });

  return (
    "installed to " +
    dir +
    (flag("--mito-mode") ? " with Mito mode on" : "") +
    (ed ? " with Ed add-ons: " + (names.join(",") || "none") : "")
  );
}
