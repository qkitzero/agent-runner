import { readdirSync } from "node:fs";
import { App } from "@slack/bolt";
import { loadConfig } from "./config.ts";
import { createRepoTokenIssuer } from "./github.ts";
import { createMentionHandler } from "./handler.ts";
import { runJob } from "./job.ts";

const taskNames = readdirSync(process.env["TASKS_DIR"] ?? "/app/tasks", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const config = loadConfig(process.env, taskNames);

const app = new App({
  token: config.botToken,
  signingSecret: config.signingSecret,
  processBeforeResponse: true,
});

const handleMention = createMentionHandler(config, {
  runJob: (env) => runJob(config, env),
  ...(config.githubApp ? { createRepoToken: createRepoTokenIssuer(config.githubApp) } : {}),
  postMessage: async (channel, threadTs, text) => {
    await app.client.chat.postMessage({ channel, thread_ts: threadTs, text });
  },
  addReaction: async (channel, timestamp, name) => {
    await app.client.reactions.add({ channel, timestamp, name });
  },
  log: (message) => console.error(message),
});

app.event("app_mention", async ({ event, context }) => {
  if (context.retryNum !== undefined) {
    return;
  }

  await handleMention(event);
});

await app.start(config.port);

process.on("SIGTERM", () => {
  void app.stop().then(() => process.exit(0));
});
