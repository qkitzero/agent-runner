import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { loadConfig } from "./config.ts";
import { createRepoToken } from "./github.ts";
import { createHandler } from "./handler.ts";
import { runJob } from "./job.ts";
import { addReaction, postMessage } from "./slack.ts";

const MAX_BODY_BYTES = 1024 * 1024;

const taskNames = readdirSync(process.env["TASKS_DIR"] ?? "/app/tasks", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const config = loadConfig(process.env, taskNames);

const now = () => Math.floor(Date.now() / 1000);
const { githubApp } = config;

const handle = createHandler(config, {
  runJob: (env) => runJob(config, env),
  ...(githubApp ? { createRepoToken: (repo: string) => createRepoToken(githubApp, repo, now()) } : {}),
  postMessage: (channel, threadTs, text) => postMessage(config.botToken, channel, threadTs, text),
  addReaction: (channel, timestamp, name) => addReaction(config.botToken, channel, timestamp, name),
  now,
  log: (message) => console.error(message),
});

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  let size = 0;

  req.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      res.writeHead(413).end();
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", () => {
    handle({
      method: req.method ?? "",
      path: (req.url ?? "").split("?")[0] ?? "",
      headers: {
        "x-slack-request-timestamp": header(req.headers["x-slack-request-timestamp"]),
        "x-slack-signature": header(req.headers["x-slack-signature"]),
        "x-slack-retry-num": header(req.headers["x-slack-retry-num"]),
      },
      body: Buffer.concat(chunks).toString("utf8"),
    })
      .then((response) => {
        res.writeHead(response.status, { "content-type": "text/plain; charset=utf-8" });
        res.end(response.body);
      })
      .catch((error: unknown) => {
        console.error(String(error));
        res.writeHead(500).end();
      });
  });
});

server.listen(config.port);

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
