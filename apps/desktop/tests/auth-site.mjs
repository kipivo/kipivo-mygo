import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

// An optional contract test can run the reference checkout directly. Imports
// use its pinned dependencies, and storage is always a disposable PGlite DB.
const source = (relative) => import(pathToFileURL(join(process.argv[2], relative)).href);
await source("scripts/workspace/typescript.mjs");
const { createTestDatabase } = await source("packages/db/src/testing.ts");
const { createApi } = await source("apps/api/src/app.ts");
const database = await createTestDatabase();
let api;
let origin;
const server = createServer(async (req, res) => {
  try {
    if (!api || !req.url.startsWith("/api/auth/")) throw new Error();
    const data = [];
    for await (const buf of req) data.push(buf);
    const response = await api(
      new Request(origin + req.url, {
        method: req.method,
        headers: req.headers,
        body: data.length ? Buffer.concat(data) : undefined,
      }),
    );
    res.writeHead(response.status, { "content-type": "application/json" });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500);
    res.end("{}");
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
origin = "http://127.0.0.1:" + server.address().port;
try {
  api = createApi(database.db, { baseURL: origin, secret: randomUUID() });
  if (!(await api(new Request(origin + "/api/health"))).ok) throw new Error();
  let cookie = "";
  async function browser(path, body) {
    const response = await api(
      new Request(origin + "/api/auth/" + path, {
        method: body ? "POST" : "GET",
        headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    if (!response.ok) throw new Error("test browser request failed");
    return response;
  }
  const created = await browser("sign-up/email", {
    name: "Local user",
    email: "local@example.test",
    password: randomUUID(),
  });
  cookie = created.headers
    .getSetCookie()
    .find((c) => c.startsWith("kipivo.session_token="))
    ?.split(";")[0];
  if (!cookie) throw new Error();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  process.stdout.write(origin + "\n");
  for await (const line of lines) {
    if (line === "exit") break;
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(line)) throw new Error();
    const review = await browser("device?user_code=" + line);
    if ((await review.json()).client_id !== "kipivo-desktop") throw new Error();
    await browser("device/approve", { userCode: line });
    process.stdout.write("approved\n");
  }
  lines.close();
  process.stdin.unref();
} finally {
  server.close();
  await database.close();
}
