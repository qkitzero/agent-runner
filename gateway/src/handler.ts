import type { Config } from "./config.ts";
import { parseMention, verifySignature } from "./slack.ts";

export type GatewayRequest = {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
};

export type GatewayResponse = {
  status: number;
  body: string;
};

export type Deps = {
  runJob(env: Record<string, string>): Promise<void>;
  createRepoToken?(repo: string): Promise<string>;
  postMessage(channel: string, threadTs: string, text: string): Promise<void>;
  addReaction(channel: string, timestamp: string, name: string): Promise<void>;
  now(): number;
  log(message: string): void;
};

type SlackEvent = {
  type?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  channel?: string;
  ts?: string;
  thread_ts?: string;
};

type SlackPayload = {
  type?: string;
  challenge?: string;
  event?: SlackEvent;
};

const OK: GatewayResponse = { status: 200, body: "" };
const ACCEPTED_REACTION = "eyes";

export function createHandler(config: Config, deps: Deps) {
  async function reply(channel: string, threadTs: string, text: string): Promise<void> {
    try {
      await deps.postMessage(channel, threadTs, text);
    } catch (error) {
      deps.log(String(error));
    }
  }

  async function handleMention(event: SlackEvent): Promise<void> {
    const { user, channel, ts } = event;

    if (!user || !channel || !ts || event.bot_id) {
      return;
    }

    const threadTs = event.thread_ts ?? ts;

    if (!config.allowedUsers.has(user)) {
      deps.log(`rejected user: ${user}`);
      await reply(channel, threadTs, "このユーザーからの依頼は許可されていません。");
      return;
    }

    const { task, input, repo, issue } = parseMention(
      event.text ?? "",
      config.tasks,
      config.defaultTask,
    );

    const env: Record<string, string> = {
      TASK: task,
      INPUT: input,
      SLACK_CHANNEL: channel,
      SLACK_THREAD_TS: threadTs,
    };

    if (repo !== undefined) {
      if (!deps.createRepoToken) {
        await reply(channel, threadTs, "GitHub App が設定されていません。");
        return;
      }

      try {
        env["GITHUB_TOKEN"] = await deps.createRepoToken(repo);
      } catch (error) {
        deps.log(String(error));
        await reply(
          channel,
          threadTs,
          `リポジトリ \`${repo}\` を利用できません。GitHub App がインストールされているか確認してください。`,
        );
        return;
      }

      env["REPO"] = repo;

      if (issue !== undefined) {
        env["ISSUE"] = issue;
      }
    }

    try {
      await deps.runJob(env);
    } catch (error) {
      deps.log(String(error));
      await reply(channel, threadTs, "起動に失敗しました。");
      return;
    }

    try {
      await deps.addReaction(channel, ts, ACCEPTED_REACTION);
    } catch (error) {
      deps.log(String(error));
      await reply(channel, threadTs, `受け付けました（\`${task}\`）。`);
    }
  }

  return async function handle(request: GatewayRequest): Promise<GatewayResponse> {
    if (request.method !== "POST" || request.path !== "/slack/events") {
      return { status: 404, body: "" };
    }

    const valid = verifySignature(
      config.signingSecret,
      request.headers["x-slack-request-timestamp"],
      request.headers["x-slack-signature"],
      request.body,
      deps.now(),
    );

    if (!valid) {
      return { status: 401, body: "" };
    }

    let payload: SlackPayload;

    try {
      payload = JSON.parse(request.body) as SlackPayload;
    } catch {
      return { status: 400, body: "" };
    }

    if (payload.type === "url_verification") {
      return { status: 200, body: payload.challenge ?? "" };
    }

    if (request.headers["x-slack-retry-num"] !== undefined) {
      return OK;
    }

    if (payload.type === "event_callback" && payload.event?.type === "app_mention") {
      await handleMention(payload.event);
    }

    return OK;
  };
}
