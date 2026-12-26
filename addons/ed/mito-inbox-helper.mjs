import { createServer } from "node:http";

const names = process.argv.slice(2);
if (names.length === 0) process.exit(0);

const port = Number(process.env.MITO_HELPER_PORT || 48792);
const routes = { todo: "todo", docs: "docs", muse: "muse" };

createServer((req, res) => {
  const send = (status, body = "") => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body && JSON.stringify(body));
  };
  if (req.method !== "GET") return send(405);
  if (req.headers.host !== "127.0.0.1:" + port) return send(403);
  if (
    req.rawHeaders.some((header, i) => i % 2 === 0 && header.toLowerCase() === "origin")
  )
    return send(403);
  const name = routes[req.url.slice(1)];
  if (!name || !names.includes(name)) return send(404);
  send(200, { stub: "U12 slot", add_on: name, items: [] });
}).listen(port, "127.0.0.1");
