import { writeFileSync } from "node:fs";
import { bundle } from "./bundle.mjs";
import { stageOwned } from "./stage-ed.mjs";

writeFileSync("mito-home.mjs", await bundle());
await stageOwned("dist");
