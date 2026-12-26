import { writeFileSync } from "node:fs";
import { bundle } from "./bundle.mjs";
import { stageEd } from "./stage-ed.mjs";

writeFileSync("mito-home.mjs", await bundle());
await stageEd("dist/ed");
