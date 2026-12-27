import assert from "node:assert/strict";
import { test } from "node:test";
import type { Config } from "./config.ts";
import { createMentionHandler, type MentionEvent } from "./handler.ts";

const config: Config = {
  signingSecret: "test-secret",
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

  const handle = createMentionHandler(config, {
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
    log: () => {},
  });

  return { handle, runs, messages, reactions };
}

function mention(event: MentionEvent = {}): MentionEvent {
  return {
    user: "U_ALLOWED",
    text: "<@U_BOT> hello world",
    channel: "C1",
    ts: "100.1",
    ...event,
  };
}

test("runs the named task and reacts to the mention", async () => {
  const { handle, runs, messages, reactions } = setup();

  await handle(mention());

  assert.deepEqual(runs, [
    { TASK: "hello", INPUT: "world", SLACK_CHANNEL: "C1", SLACK_THREAD_TS: "100.1" },
  ]);
  assert.deepEqual(reactions, [{ channel: "C1", timestamp: "100.1", name: "eyes" }]);
  assert.equal(messages.length, 0);
});

test("runs the default task when the first word is not a task", async () => {
  const { handle, runs } = setup();

  await handle(mention({ text: "<@U_BOT> what is &lt;this&gt; &amp; that" }));

  assert.equal(runs[0]?.["TASK"], "research");
  assert.equal(runs[0]?.["INPUT"], "what is <this> & that");
});

test("posts results to the existing thread and reacts to the mention itself", async () => {
  const { handle, runs, reactions } = setup();

  await handle(mention({ ts: "120.7", thread_ts: "90.5" }));

  assert.equal(runs[0]?.["SLACK_THREAD_TS"], "90.5");
  assert.deepEqual(reactions, [{ channel: "C1", timestamp: "120.7", name: "eyes" }]);
});

test("replies in the thread when the reaction fails", async () => {
  const { handle, runs, messages } = setup({ addReactionFails: true });

  await handle(mention());

  assert.equal(runs.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.threadTs, "100.1");
  assert.match(messages[0]?.text ?? "", /受け付けました/);
});

test("does not run for a user who is not allowed", async () => {
  const { handle, runs, messages, reactions } = setup();

  await handle(mention({ user: "U_OTHER" }));

  assert.equal(runs.length, 0);
  assert.equal(reactions.length, 0);
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.text ?? "", /許可されていません/);
});

test("ignores mentions from bots", async () => {
  const { handle, runs, messages } = setup();

  await handle(mention({ bot_id: "B1" }));

  assert.equal(runs.length, 0);
  assert.equal(messages.length, 0);
});

test("reports a failure to start the job", async () => {
  const { handle, messages, reactions } = setup({ runJobFails: true });

  await handle(mention());

  assert.equal(reactions.length, 0);
  assert.equal(messages.length, 1);
  assert.match(messages[0]?.text ?? "", /起動に失敗しました/);
});

test("passes the repository and a token to the job", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(mention({ text: "<@U_BOT> hello owner/repo #12 fix it" }));

  assert.deepEqual(runs, [
    {
      TASK: "hello",
      INPUT: "owner/repo #12 fix it",
      SLACK_CHANNEL: "C1",
      SLACK_THREAD_TS: "100.1",
      GITHUB_TOKEN: "token-for-owner/repo",
      REPO: "owner/repo",
    },
  ]);
});

test("reads the repository from an issue link", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(mention({ text: "<@U_BOT> hello <https://github.com/owner/my.repo/issues/7> please" }));

  assert.equal(runs[0]?.["REPO"], "owner/my.repo");
  assert.equal(runs[0]?.["INPUT"], "https://github.com/owner/my.repo/issues/7 please");
});

test("uses the default task when only a repository is given", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(mention({ text: "<@U_BOT> owner/repo what does this do" }));

  assert.equal(runs[0]?.["TASK"], "research");
  assert.equal(runs[0]?.["REPO"], "owner/repo");
});

test("does not treat ordinary text with a slash as a repository", async () => {
  const { handle, runs } = setup({ github: "ok" });

  await handle(mention({ text: "<@U_BOT> hello 料金/無料枠 を調べて" }));

  assert.equal(runs[0]?.["REPO"], undefined);
  assert.equal(runs[0]?.["INPUT"], "料金/無料枠 を調べて");
});

test("does not run when the github app is not configured", async () => {
  const { handle, runs, messages } = setup();

  await handle(mention({ text: "<@U_BOT> hello owner/repo" }));

  assert.equal(runs.length, 0);
  assert.match(messages[0]?.text ?? "", /設定されていません/);
});

test("does not run when a token cannot be issued for the repository", async () => {
  const { handle, runs, messages, reactions } = setup({ github: "fails" });

  await handle(mention({ text: "<@U_BOT> hello owner/repo" }));

  assert.equal(runs.length, 0);
  assert.equal(reactions.length, 0);
  assert.match(messages[0]?.text ?? "", /owner\/repo/);
});
