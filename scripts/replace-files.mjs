import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export function replaceFiles(dir, files, overrides = {}) {
  const io = {
    lstatSync,
    mkdirSync,
    mkdtempSync,
    renameSync,
    rmSync,
    writeFileSync,
    ...overrides,
  };
  io.mkdirSync(dir, { recursive: true });
  for (const [name] of files) {
    let info = null;
    try {
      info = io.lstatSync(join(dir, name));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (info?.isDirectory())
      throw new Error(join(dir, name) + " is a folder; nothing was changed");
  }
  const scratch = io.mkdtempSync(join(dir, ".stage-"));
  const fresh = join(scratch, "new");
  const aside = join(scratch, "aside");
  const moved = [];
  const placed = [];
  const problems = [];
  let failure = null;
  try {
    io.mkdirSync(fresh);
    io.mkdirSync(aside);
    for (const [name, data] of files)
      io.writeFileSync(join(fresh, name), data, { flag: "wx" });
    for (const [name] of files) {
      let exists = true;
      try {
        io.lstatSync(join(dir, name));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        exists = false;
      }
      if (exists) {
        io.renameSync(join(dir, name), join(aside, name));
        moved.push(name);
      }
      io.renameSync(join(fresh, name), join(dir, name));
      placed.push(name);
    }
  } catch (error) {
    failure = error;
  }
  if (failure) {
    for (const name of [...placed].reverse()) {
      try {
        io.rmSync(join(dir, name), { force: true });
      } catch (error) {
        problems.push(name + ": " + error.message);
      }
    }
    for (const name of moved) {
      try {
        io.renameSync(join(aside, name), join(dir, name));
      } catch (error) {
        problems.push(name + ": " + error.message);
      }
    }
  }
  const keep = failure && problems.length > 0;
  const notes = [];
  if (!keep) {
    try {
      io.rmSync(scratch, { recursive: true, force: true });
    } catch (error) {
      notes.push("could not remove " + scratch + ": " + error.message);
    }
  }
  if (failure)
    throw new Error(
      [
        failure.message,
        ...(keep
          ? [
              "restore failed (" +
                problems.join("; ") +
                "); the originals are kept in " +
                aside,
            ]
          : []),
        ...notes,
      ].join("; "),
      { cause: failure },
    );
  if (notes.length) throw new Error("staged OK but " + notes.join("; "));
}
