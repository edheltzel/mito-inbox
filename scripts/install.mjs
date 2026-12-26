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

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const withValue = value("--with");
const ed = flag("--ed") || withValue !== null;
const names = withValue === null ? [] : withValue.split(",");
const KNOWN = ["todo", "docs", "muse"];
for (const name of names)
  if (!KNOWN.includes(name))
    stop("unknown add-on '" + name + "'. Known: " + KNOWN.join(", "));
if (withValue !== null && withValue === "") stop("--with needs add-on names: " + KNOWN.join(", "));
if (names.includes("muse") && !names.includes("docs"))
  stop("add-on 'muse' needs 'docs': use --with docs,muse");

const dir = value("--dir") || join(homedir(), ".empryo", "morphs");
const source = ed ? "dist/ed" : ".";
if (ed && !existsSync("dist/ed/manifest.json")) stop("dist/ed is missing: run npm run build");

const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
if (flag("--mito-mode"))
  for (const name of ["BOARD_NOTES", "RECEIPTS", "RULES"])
    manifest.vars[name].default = "on";

const preset = ed ? JSON.parse(readFileSync("dist/ed/manifest.json", "utf8")) : null;
const helperFile = preset ? preset.helper.file : "mito-inbox-helper.mjs";
if (preset) {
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
