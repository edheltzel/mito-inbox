import { install } from "./install-core.mjs";

try {
  console.log(install(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
