import type { Config } from "./config.ts";
import { parseMention } from "./slack.ts";

export type Deps = {
  runJob(env: Record<string, string>): Promise<void>;
  createRepoToken?(repo: string): Promise<string>;
  postMessage(channel: string, threadTs: string, text: string): Promise<void>;
  addReaction(channel: string, timestamp: string, name: string): Promise<void>;
  log(message: string): void;
};

export type MentionEvent = {
  user?: string;
  bot_id?: string;
  text?: string;
  channel?: string;
  ts?: string;
  thread_ts?: string;
};

const ACCEPTED_REACTION = "eyes";

export function createMentionHandler(config: Config, deps: Deps) {
  async function reply(channel: string, threadTs: string, text: string): Promise<void> {
    try {
      await deps.postMessage(channel, threadTs, text);
    } catch (error) {
      deps.log(String(error));
    }
  }

  return async function handleMention(event: MentionEvent): Promise<void> {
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

    const { task, input, repo } = parseMention(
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
  };
}
