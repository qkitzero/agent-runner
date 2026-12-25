import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import type { Config } from "./config.ts";
import { createHandler, type GatewayRequest } from "./handler.ts";

const NOW = 1_800_000_000;
const SECRET = "test-secret";

const config: Config = {
  signingSecret: SECRET,
  botToken: "xoxb-test",
  allowedUsers: new Set(["U_ALLOWED"]),
  projectId: "project",
  region: "region",
  jobName: "job",
  tasks: new Set(["hello", "research"]),
  defaultTask: "research",
  githubApp: undefined,
  port: 8080,
};

function setup(
  options: {
    runJobFails?: boolean;
    addReactionFails?: boolean;
    github?: "ok" | "fails";
  } = {},
) {
  const runs: Record<string, string>[] = [];
  const messages: { channel: string; threadTs: string; text: string }[] = [];
  const reactions: { channel: string; timestamp: string; name: string }[] = [];

  const handle = createHandler(config, {
    runJob: async (env) => {
      if (options.runJobFails) {
        throw new Error("failed");
      }
      runs.push(env);
    },
    ...(options.github
      ? {
          createRepoToken: async (repo: string) => {
            if (options.github === "fails") {
              throw new Error("failed");
            }
            return `token-for-${repo}`;
          },
        }
      : {}),
    postMessage: async (channel, threadTs, text) => {
      messages.push({ channel, threadTs, text });
    },
    addReaction: async (channel, timestamp, name) => {
      if (options.addReactionFails) {
        throw new Error("failed");
      }
      reactions.push({ channel, timestamp, name });
    },
    now: () => NOW,
    log: () => {},
  });

  return { handle, runs, messages, reactions };
}

function signed(payload: unknown, overrides: Partial<GatewayRequest> = {}): GatewayRequest {
  const body = JSON.stringify(payload);
  const timestamp = String(NOW);
  const signature =
    "v0=" + createHmac("sha256", SECRET).update(`v0:${timestamp}:${body}`).digest("hex");

  return {
    method: "POST",
    path: "/slack/events",
    headers: {
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body,
    ...overrides,
  };
}

function mention(event: Record<string, unknown> = {}) {
  return {
    type: "event_callback",
    event: {
      type: "app_mention",
      user: "U_ALLOWED",
      text: "<@U_BOT> hello world",
      channel: "C1",
      ts: "100.1",
      ...event,
    },
  };
}

test("runs the named task and reacts to the mention", async () => {
  const { handle, runs, messages, reactions } = setup();

  const response = await handle(signed(mention()));

  assert.equal(response.status, 200);
  assert.deepEqual(runs, [
    { TASK: "hello", INPUT: "world", SLACK_CHANNEL: "C1", SLACK_THREAD_TS: "100.1" },
  ]);
  assert.deepEqual(reactions, [{ channel: "C1", timestamp: "100.1", name: "eyes" }]);
  assert.equal(messages.length, 0);
});

test("reacts to the mention itself inside a thread", async () => {
  const { handle, reactions } = setup();

  await handle(signed(mention({ ts: "120.7", thread_ts: "90.5" })));

  assert.deepEqual(reactions, [{ channel: "C1", timestamp: "120.7", name: "eyes" }]);
});

test("replies in the thread when the reaction fails", async () => {
  const { handle, runs, messages } = setup({ addReactionFails: true });

  await handle(signed(mention()));

  assert.equal(runs.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.threadTs, "100.1");
  assert.match(messages[0]?.text ?? "", /受け付けました/);
});

test("uses the default task when the first word is not a task", async () => {
  const { handle, runs } = setup();

  await handle(signed(mention({ text: "<@U_BOT> Cloud Run &amp; Jobs の料金" })));

  assert.deepEqual(runs, [
    {
      TASK: "research",
      INPUT: "Cloud Run & Jobs の料金",
      SLACK_CHANNEL: "C1",
      SLACK_THREAD_TS: "100.1",
    },
  ]);
});

test("replies in the existing thread", async () => {
  const { handle, runs } = setup();

  await handle(signed(mention({ thread_ts: "90.5" })));

  assert.equal(runs[0]?.["SLACK_THREAD_TS"], "90.5");
});

test("rejects an invalid signature", async () => {
  const { handle, runs } = setup();
  const request = signed(mention());
  request.headers["x-slack-signature"] = "v0=" + "0".repeat(64);

  const response = await handle(request);

  assert.equal(response.status, 401);
  assert.equal(runs.length, 0);
});

test("rejects a body that does not match the signature", async () => {
  const { handle, runs } = setup();
  const request = signed(mention());
  request.body = JSON.stringify(mention({ user: "U_ALLOWED", text: "<@U_BOT> hello tampered" }));

  const response = await handle(request);

  assert.equal(response.status, 401);
  assert.equal(runs.length, 0);
});

test("rejects an old timestamp", async () => {
  const { handle, runs } = setup();
  const body = JSON.stringify(mention());
  const timestamp = String(NOW - 301);
  const signature =
    "v0=" + createHmac("sha256", SECRET).update(`v0:${timestamp}:${body}`).digest("hex");

  const response = await handle(
    signed(mention(), {
      headers: { "x-slack-request-timestamp": timestamp, "x-slack-signature": signature },
    }),
  );

  assert.equal(response.status, 401);
  assert.equal(runs.length, 0);
});

test("does not run for a user who is not allowed", async () => {
  const { handle, runs, messages, reactions } = setup();

  const response = await handle(signed(mention({ user: "U_OTHER" })));

  assert.equal(response.status, 200);
  assert.equal(runs.length, 0);
  assert.equal(reactions.length, 0);
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.text ?? "", /許可されていません/);
});

test("ignores retries", async () => {
  const { handle, runs } = setup();
  const request = signed(mention());
  request.headers["x-slack-retry-num"] = "1";

  const response = await handle(request);

  assert.equal(response.status, 200);
  assert.equal(runs.length, 0);
});

test("ignores bot messages and other events", async () => {
  const { handle, runs } = setup();

  await handle(signed(mention({ bot_id: "B1" })));
  await handle(signed({ type: "event_callback", event: { type: "message", user: "U_ALLOWED" } }));

  assert.equal(runs.length, 0);
});

test("answers the url verification challenge", async () => {
  const { handle } = setup();

  const response = await handle(signed({ type: "url_verification", challenge: "abc" }));

  assert.deepEqual(response, { status: 200, body: "abc" });
});

test("reports a failure to start the job", async () => {
  const { handle, messages, reactions } = setup({ runJobFails: true });

  const response = await handle(signed(mention()));

  assert.equal(response.status, 200);
  assert.equal(reactions.length, 0);
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.text ?? "", /失敗/);
});

test("returns 404 for other paths", async () => {
  const { handle } = setup();

  const response = await handle(signed(mention(), { path: "/" }));

  assert.equal(response.status, 404);
});

test("passes the repository, the issue and a token to the job", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(signed(mention({ text: "<@U_BOT> hello owner/repo #12 fix it" })));

  assert.deepEqual(runs, [
    {
      TASK: "hello",
      INPUT: "#12 fix it",
      SLACK_CHANNEL: "C1",
      SLACK_THREAD_TS: "100.1",
      GITHUB_TOKEN: "token-for-owner/repo",
      REPO: "owner/repo",
      ISSUE: "12",
    },
  ]);
});

test("reads the repository and the issue from an issue link", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(
    signed(mention({ text: "<@U_BOT> hello <https://github.com/owner/my.repo/issues/7> please" })),
  );

  assert.equal(runs[0]?.["REPO"], "owner/my.repo");
  assert.equal(runs[0]?.["ISSUE"], "7");
  assert.equal(runs[0]?.["INPUT"], "please");
});

test("uses the default task when only a repository is given", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(signed(mention({ text: "<@U_BOT> owner/repo what does this do" })));

  assert.equal(runs[0]?.["TASK"], "research");
  assert.equal(runs[0]?.["REPO"], "owner/repo");
  assert.equal(runs[0]?.["ISSUE"], undefined);
  assert.equal(runs[0]?.["INPUT"], "what does this do");
});

test("does not treat ordinary text with a slash as a repository", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(signed(mention({ text: "<@U_BOT> hello 料金/無料枠 を調べて" })));

  assert.equal(runs[0]?.["REPO"], undefined);
  assert.equal(runs[0]?.["INPUT"], "料金/無料枠 を調べて");
});

test("does not run when the github app is not configured", async () => {
  const { handle, runs, messages } = setup();

  await handle(signed(mention({ text: "<@U_BOT> hello owner/repo" })));

  assert.equal(runs.length, 0);
  assert.match(messages[0]?.text ?? "", /設定されていません/);
});

test("does not run when a token cannot be issued for the repository", async () => {
  const { handle, runs, messages, reactions } = setup({ github: "fails" });

  await handle(signed(mention({ text: "<@U_BOT> hello owner/repo" })));

  assert.equal(runs.length, 0);
  assert.equal(reactions.length, 0);
  assert.match(messages[0]?.text ?? "", /owner\/repo/);
});
