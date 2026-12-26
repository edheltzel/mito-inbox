import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const KNOWN = ["todo", "docs", "muse"];
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const stop = (message) => {
  console.error(message);
  process.exit(1);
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
const from = value("--ed-from") || "dist/ed";
const source = ed ? from : ".";
if (ed && !existsSync(join(from, "manifest.json")))
  stop(from + " is missing: run npm run build");

const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
if (flag("--mito-mode"))
  for (const name of ["BOARD_NOTES", "RECEIPTS", "RULES"])
    manifest.vars[name].default = "on";

const preset = ed ? JSON.parse(readFileSync(join(from, "manifest.json"), "utf8")) : null;
const helperFile = preset ? preset.helper.file : "mito-inbox-helper.mjs";
if (preset) {
  manifest.state.show_failures ??= true;
  manifest.vars[preset.var.name] = {
    label: preset.var.label,
    hint: preset.var.hint,
    default: names.length ? names.join(",") : "none",
  };
  if (names.length) {
    manifest.helper = {
      run: [preset.helper.runner, helperFile, ...names].join(" "),
      port: preset.helper.port,
      hint: preset.helper.hint,
    };
    for (const name of names) manifest.pulses.push(...preset.addons[name].pulses);
  }
}

mkdirSync(dir, { recursive: true });
copyFileSync(join(source, "mito-home.mjs"), join(dir, "mito-home.mjs"));
rmSync(join(dir, helperFile), { force: true });
if (names.length) copyFileSync(join(source, helperFile), join(dir, helperFile));
writeFileSync(join(dir, "mito-home.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(
  "installed to " +
    dir +
    (flag("--mito-mode") ? " with Mito mode on" : "") +
    (ed ? " with Ed add-ons: " + (names.join(",") || "none") : ""),
);
