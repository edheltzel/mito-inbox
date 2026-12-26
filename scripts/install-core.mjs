import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

const KNOWN = ["todo", "docs", "muse"];

function canonical(path) {
  let rest = [];
  let base = resolve(path);
  while (!existsSync(base) && dirname(base) !== base) {
    rest.unshift(basename(base));
    base = dirname(base);
  }
  return join(realpathSync(base), ...rest);
}

function sameFolder(a, b) {
  if (canonical(a) === canonical(b)) return true;
  if (!existsSync(a) || !existsSync(b)) return false;
  const x = statSync(a);
  const y = statSync(b);
  return x.dev === y.dev && x.ino === y.ino;
}
const HELPER_FILE = "mito-inbox-helper.mjs";
const PLACEHOLDER = '"@@MITO_ED_ADDONS@@"';
const FLAGS = new Set(["--ed", "--mito-mode"]);
const VALUED = new Set(["--dir", "--with"]);

function parse(args) {
  const found = new Map();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const take = VALUED.has(arg);
    if (!take && !FLAGS.has(arg)) throw new Error("unknown argument '" + arg + "'");
    if (found.has(arg)) throw new Error(arg + " is given once");
    if (take) {
      const next = args[++i];
      if (next === undefined || next.startsWith("--") || next.trim() === "")
        throw new Error(arg + " needs a value");
      found.set(arg, next);
    } else found.set(arg, true);
  }
  return found;
}

export function install(
  args,
  {
    edSource = "dist/ed",
    fs: overrides = {},
    env = process.env,
    tty = Boolean(process.stdin.isTTY),
  } = {},
) {
  const io = {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    renameSync,
    rmSync,
    rmdirSync,
    writeFileSync,
    ...overrides,
  };
  const stop = (message) => {
    throw new Error(message);
  };

  const given = parse(args);
  const withValue = given.has("--with") ? given.get("--with") : null;
  const ed = given.has("--ed") || withValue !== null;
  const names = withValue === null ? [] : withValue.split(",");
  for (const name of names)
    if (!KNOWN.includes(name))
      stop("unknown add-on '" + name + "'. Known: " + KNOWN.join(", "));
  if (new Set(names).size !== names.length)
    stop("--with lists an add-on twice: " + withValue);
  if (names.includes("muse") && !names.includes("docs"))
    stop("add-on 'muse' needs 'docs': use --with docs,muse");

  const home = env.HOME || homedir();
  const defaultDir = join(home, ".empryo", "morphs");
  const dir = given.get("--dir") || defaultDir;
  if ("EMPRYO_TMP" in env) {
    const parts = canonical(dir).split(sep);
    const underTmp = parts.some(
      (part, i) => part === ".empryo" && parts[i + 1] === "tmp" && i + 2 < parts.length,
    );
    if (!given.has("--dir") || !underTmp)
      stop(
        "inside an Empryo lane, pass --dir <folder under .empryo/tmp>; the default folder is not touched from a lane",
      );
  } else if (!tty && sameFolder(dir, defaultDir)) {
    stop(
      "with no terminal, pass --dir; the default folder " +
        defaultDir +
        " is only installed into from a terminal",
    );
  }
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
  if (given.has("--mito-mode"))
    for (const name of ["BOARD_NOTES", "RECEIPTS", "RULES"])
      manifest.vars[name].default = "on";

  let bundle = readFileSync(join(source, "mito-home.mjs"));
  if (ed) {
    const preset = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
    const text = bundle.toString("utf8");
    if (text.split(PLACEHOLDER).length !== 2)
      stop("the Ed bundle has no add-on marker: run npm run build");
    bundle = text.replace(PLACEHOLDER, JSON.stringify(names.join(",") || "none"));
    manifest.state.show_failures ??= true;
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
    ["mito-home.mjs", bundle],
    ...(names.length ? [[HELPER_FILE, readFileSync(join(source, HELPER_FILE))]] : []),
    ["mito-home.json", JSON.stringify(manifest, null, 2) + "\n"],
  ];
  const removed = names.length ? [] : [HELPER_FILE];
  const touched = [...files.map(([name]) => name), ...removed];

  const madeDir = !existsSync(dir);
  const token = () => (io.token ? io.token() : randomBytes(6).toString("hex"));
  const staged = files.map(([name, data]) => ({
    name,
    data,
    temp: join(dir, "." + name + "." + token() + ".tmp"),
    created: false,
  }));
  const before = new Set();
  const changed = new Set();
  let vault;
  let failure = null;
  try {
    io.mkdirSync(dir, { recursive: true });
    vault = io.mkdtempSync(join(dirname(dir), ".mito-install-"));
    for (const name of touched)
      if (existsSync(join(dir, name))) {
        io.copyFileSync(join(dir, name), join(vault, name));
        before.add(name);
      }
    for (const item of staged) {
      try {
        io.writeFileSync(item.temp, item.data, { flag: "wx" });
        item.created = true;
      } catch (error) {
        item.created = error.code !== "EEXIST";
        throw error;
      }
    }
    for (const { name, temp } of staged) {
      changed.add(name);
      io.renameSync(temp, join(dir, name));
    }
    for (const name of removed) {
      changed.add(name);
      io.rmSync(join(dir, name), { force: true });
    }
  } catch (error) {
    failure = error;
  }

  const rollbackErrors = [];
  const notes = [];
  if (failure)
    for (const name of changed) {
      try {
        if (before.has(name)) io.copyFileSync(join(vault, name), join(dir, name));
        else io.rmSync(join(dir, name), { force: true });
      } catch (error) {
        rollbackErrors.push(name + ": " + error.message);
      }
    }
  for (const { temp, created } of staged) {
    if (!created) continue;
    try {
      io.rmSync(temp, { force: true });
    } catch (error) {
      notes.push("could not remove " + temp + ": " + error.message);
    }
  }
  const keepVault = failure && rollbackErrors.length > 0;
  if (vault && !keepVault) {
    try {
      io.rmSync(vault, { recursive: true, force: true });
    } catch (error) {
      notes.push("could not remove the backup folder " + vault + ": " + error.message);
    }
  }
  if (failure && madeDir && !keepVault) {
    try {
      io.rmdirSync(dir);
    } catch (error) {
      if (error.code !== "ENOENT")
        notes.push("could not remove " + dir + ": " + error.message);
    }
  }
  if (failure) {
    const lines = [failure.message];
    if (rollbackErrors.length)
      lines.push(
        "rollback failed (" +
          rollbackErrors.join("; ") +
          "); the original files are kept in " +
          vault,
      );
    lines.push(...notes);
    throw new Error(lines.join("; "), { cause: failure });
  }

  return (
    "installed to " +
    dir +
    (given.has("--mito-mode") ? " with Mito mode on" : "") +
    (ed ? " with Ed add-ons: " + (names.join(",") || "none") : "") +
    notes.map((note) => "\n" + note).join("")
  );
}
