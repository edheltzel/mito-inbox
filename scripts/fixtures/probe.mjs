import fs from "node:fs";
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

const log = process.env.PROBE_LOG;
const fixture = process.env.MITO_FIXTURE && resolve(process.env.MITO_FIXTURE);
const note = (kind, what) => appendFileSync(log, kind + " " + what + "\n");
const inside = (path) =>
  fixture && typeof path === "string" && resolve(path).startsWith(fixture);
const reads = [
  "openSync",
  "readFileSync",
  "readdirSync",
  "opendirSync",
  "createReadStream",
  "open",
  "readFile",
  "readdir",
  "opendir",
];
const launches = [
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
];

const watched = { ...fs };
for (const name of reads)
  watched[name] = (path, ...rest) => {
    if (inside(path)) note("open", name + " " + path);
    return fs[name](path, ...rest);
  };
watched.promises = { ...fs.promises };
for (const name of ["open", "readFile", "readdir", "opendir"])
  watched.promises[name] = (path, ...rest) => {
    if (inside(path)) note("open", "promises." + name + " " + path);
    return fs.promises[name](path, ...rest);
  };

const spawned = { ...childProcess };
for (const name of launches)
  spawned[name] = (command, ...rest) => {
    note("launch", name + " " + command);
    return childProcess[name](command, ...rest);
  };

const realFile = Bun.file.bind(Bun);
const realSpawn = Bun.spawn.bind(Bun);
const realSpawnSync = Bun.spawnSync.bind(Bun);
Bun.file = (path, ...rest) => {
  if (inside(String(path))) note("open", "Bun.file " + path);
  return realFile(path, ...rest);
};
Bun.spawn = (command, ...rest) => {
  note("launch", "Bun.spawn " + [].concat(command?.cmd ?? command).join(" "));
  return realSpawn(command, ...rest);
};
Bun.spawnSync = (command, ...rest) => {
  note("launch", "Bun.spawnSync " + [].concat(command?.cmd ?? command).join(" "));
  return realSpawnSync(command, ...rest);
};
Bun.$ = new Proxy(Bun.$, {
  apply(target, self, args) {
    note("launch", "Bun.$ " + [].concat(args[0]).join(" "));
    return Reflect.apply(target, self, args);
  },
});

const exportsOf = (value) => () => ({
  exports: { ...value, default: value },
  loader: "object",
});
const virtual = {
  "mito-probe-fs": watched,
  "mito-probe-fs-promises": watched.promises,
  "mito-probe-child-process": spawned,
  "mito-probe-bun": { ...Bun },
};
const aliases = [
  [/(["'])bun\1/g, "mito-probe-bun"],
  [/(["'])(?:node:)?fs\/promises\1/g, "mito-probe-fs-promises"],
  [/(["'])(?:node:)?fs\1/g, "mito-probe-fs"],
  [/(["'])(?:node:)?child_process\1/g, "mito-probe-child-process"],
];
const self = new URL(import.meta.url).pathname;
const own = realFile;
Bun.plugin({
  setup(build) {
    for (const [name, value] of Object.entries(virtual))
      build.module(name, exportsOf(value));
    build.onLoad({ filter: /\.mjs$/ }, async ({ path }) => {
      if (path === self) return undefined;
      let contents = await own(path).text();
      for (const [pattern, name] of aliases)
        contents = contents.replace(pattern, (_, quote) => quote + name + quote);
      return { contents, loader: "js" };
    });
  },
});
