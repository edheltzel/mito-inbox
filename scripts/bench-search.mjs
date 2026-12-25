import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const chrome =
  process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
execFileSync("sh", ["test/setup.sh"], { stdio: "inherit" });
const profile = mkdtempSync(join(tmpdir(), "inbox-timing-"));
const port = 9300 + Math.floor(Math.random() * 500);
const browser = spawn(
  chrome,
  [
    "--headless",
    "--allow-file-access-from-files",
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profile,
    "--window-size=1300,900",
    "file://" + resolve("test/suite.html") + "?s=V16",
  ],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let result = null;
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    target = await fetch("http://127.0.0.1:" + port + "/json")
      .then((r) => r.json())
      .then((list) => list.find((t) => t.type === "page"))
      .catch(() => null);
  }
  if (!target) throw new Error("Chrome did not open the page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const ask = (expression) =>
    new Promise((done) => {
      const n = ++id;
      const on = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.id !== n) return;
        ws.removeEventListener("message", on);
        done(msg.result?.result?.value);
      };
      ws.addEventListener("message", on);
      ws.send(
        JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression } }),
      );
    });
  for (let i = 0; i < 300 && !result; i++) {
    await sleep(100);
    const text = await ask('document.getElementById("result")?.textContent || ""');
    if (text) result = JSON.parse(text).V16;
  }
  ws.close();
} finally {
  browser.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
if (!result) {
  console.error("No result: the timing run did not finish in 30 s of real time.");
  process.exit(1);
}
console.log((result.ok ? "ok   " : "FAIL ") + "real time: " + result.detail);
process.exit(result.ok ? 0 : 1);
