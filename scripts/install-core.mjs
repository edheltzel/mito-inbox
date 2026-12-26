import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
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
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse as parsePath,
  resolve,
  sep,
} from "node:path";

const KNOWN = ["todo", "docs", "muse"];

// Threat model: these guards stop accidental writes to the wrong place (a bad --dir, a
// fall-back to the default folder, a symlink alias, a case alias). They do not defend
// against a hostile process racing the installer.

function destination(path) {
  const raw = isAbsolute(path) ? path : process.cwd() + sep + path;
  let current = parsePath(raw).root;
  const missing = [];
  for (const part of raw.slice(current.length).split(sep)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (missing.length)
        throw new Error(
          "--dir goes up with .. through a folder that does not exist yet: " + path,
        );
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    if (missing.length) {
      missing.unshift(next);
      current = next;
      continue;
    }
    try {
      lstatSync(next);
    } catch (error) {
      if (error.code !== "ENOENT")
        throw new Error("--dir cannot be used: " + next + " (" + error.code + ")");
      missing.unshift(next);
      current = next;
      continue;
    }
    try {
      current = realpathSync.native(next);
    } catch (error) {
      throw new Error(
        error.code === "ENOENT"
          ? "--dir goes through a link that points nowhere: " + next
          : "--dir cannot be used: " + next + " (" + error.code + ")",
      );
    }
    if (!statSync(current).isDirectory())
      throw new Error("--dir goes through " + current + ", which is not a folder");
  }
  return { path: current, missing };
}

function canonical(path) {
  return destination(path).path;
}

function sameIdentity(a, b) {
  const x = statSync(a);
  const y = statSync(b);
  return x.dev === y.dev && x.ino === y.ino;
}

function caseInsensitive(path) {
  let at = resolve(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  for (; ; at = dirname(at)) {
    const name = basename(at);
    const swapped = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
    if (swapped !== name) {
      const twin = join(dirname(at), swapped);
      return existsSync(twin) && sameIdentity(at, twin);
    }
    if (dirname(at) === at) return false;
  }
}

function key(path) {
  const real = canonical(path);
  return caseInsensitive(path) ? real.toLowerCase() : real;
}

function sameFolder(a, b) {
  if (key(a) === key(b)) return true;
  return existsSync(a) && existsSync(b) && sameIdentity(a, b);
}

const HELPER_FILE = "mito-inbox-helper.mjs";
const PLACEHOLDER = '"@@MITO_ED_ADDONS@@"';
const MODE_PLACEHOLDER = '"@@MITO_ED_MITO_MODE@@"';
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
    hooks = {},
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
  const target = destination(given.get("--dir") || defaultDir);
  const dir = target.path;
  const guard = () => {
    if ("EMPRYO_TMP" in env) {
      const parts = key(dir).split(sep);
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
  };
  guard();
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
  const helperBytes = names.length ? readFileSync(join(source, HELPER_FILE)) : null;
  if (ed) {
    const preset = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
    const buildOf = (text) =>
      String(text).match(/\/\/ mito-ed-build: ([0-9a-f]+)\s*$/)?.[1];
    const builds = [buildOf(bundle.toString("utf8")), preset.build];
    if (helperBytes) builds.push(buildOf(helperBytes.toString("utf8")));
    if (!builds[0] || builds.some((id) => id !== builds[0]))
      stop("the Ed files are not from the same build: run npm run build");
    hooks.at?.("sources-checked");
    const text = bundle.toString("utf8");
    if (text.split(PLACEHOLDER).length !== 2)
      stop("the Ed bundle has no add-on marker: run npm run build");
    if (text.split(MODE_PLACEHOLDER).length !== 2)
      stop("the Ed bundle has no Mito-mode marker: run npm run build");
    bundle = text
      .replace(PLACEHOLDER, JSON.stringify(names.join(",") || "none"))
      .replace(MODE_PLACEHOLDER, JSON.stringify(given.has("--mito-mode") ? "on" : "off"));
    manifest.state.show_failures ??= true;
    if (names.length) {
      manifest.helper = {
        run: [preset.helper.runner, HELPER_FILE, ...names].join(" "),
        port: preset.helper.port,
        hint: preset.helper.hint,
      };
      for (const name of names) {
        manifest.pulses.push(...preset.addons[name].pulses);
        Object.assign(manifest.intents, preset.addons[name].intents);
      }
    }
  }

  const files = [
    ["mito-home.mjs", bundle],
    ...(helperBytes ? [[HELPER_FILE, helperBytes]] : []),
    ["mito-home.json", JSON.stringify(manifest, null, 2) + "\n"],
  ];
  const removed = names.length ? [] : [HELPER_FILE];
  const touched = [...files.map(([name]) => name), ...removed];

  const madeDirs = target.missing;
  const token = () => (io.token ? io.token() : randomBytes(6).toString("hex"));
  let root = dir;
  let pinned = null;
  const checkPinned = () => {
    let same = false;
    try {
      const now = statSync(pinned.real);
      same =
        realpathSync.native(pinned.real) === pinned.real &&
        now.dev === pinned.dev &&
        now.ino === pinned.ino;
    } catch {}
    if (!same)
      throw new Error("the destination changed while installing: " + pinned.real);
  };
  const at = (step) => {
    hooks.at?.(step);
    if (pinned) checkPinned();
  };
  let staged = [];
  const before = new Set();
  const changed = new Set();
  let vault;
  let failure = null;
  try {
    io.mkdirSync(dir, { recursive: true });
    guard();
    root = realpathSync.native(dir);
    const made = statSync(root);
    pinned = { real: root, dev: made.dev, ino: made.ino };
    at("validated");
    for (const name of touched) {
      let info = null;
      try {
        info = lstatSync(join(root, name));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (info && !info.isFile())
        stop(
          join(root, name) +
            " is a symlink or not a regular file; remove it yourself first, nothing was changed",
        );
    }
    vault = io.mkdtempSync(join(dirname(root), ".mito-install-"));
    for (const name of touched)
      if (existsSync(join(root, name))) {
        io.copyFileSync(join(root, name), join(vault, name));
        before.add(name);
      }
    staged = files.map(([name, data]) => ({
      name,
      data,
      temp: join(root, "." + name + "." + token() + ".tmp"),
      created: false,
    }));
    at("before-stage");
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
      at("before-rename:" + name);
      changed.add(name);
      io.renameSync(temp, join(root, name));
    }
    for (const name of removed) {
      at("before-remove:" + name);
      changed.add(name);
      io.rmSync(join(root, name), { force: true });
    }
  } catch (error) {
    failure = error;
  }

  const rollbackErrors = [];
  const notes = [];
  if (failure)
    for (const name of changed) {
      try {
        checkPinned();
        if (before.has(name)) io.copyFileSync(join(vault, name), join(root, name));
        else io.rmSync(join(root, name), { force: true });
      } catch (error) {
        rollbackErrors.push(name + ": " + error.message);
      }
    }
  for (const { temp, created } of staged) {
    if (!created) continue;
    try {
      if (pinned) checkPinned();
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
  if (failure && !keepVault)
    for (const path of madeDirs) {
      try {
        io.rmdirSync(path);
      } catch (error) {
        if (error.code !== "ENOENT")
          notes.push("could not remove " + path + ": " + error.message);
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
