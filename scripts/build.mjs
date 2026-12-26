import { writeFileSync } from "node:fs";
import { bundle } from "./bundle.mjs";

writeFileSync("mito-home.mjs", await bundle());
