import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_AGE_SECONDS = 300;

export function verifySignature(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: string,
  nowSeconds: number,
): boolean {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) {
    return false;
  }

  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_AGE_SECONDS) {
    return false;
  }

  const expected = Buffer.from(
    "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex"),
  );
  const actual = Buffer.from(signature);

  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type Mention = {
  task: string;
  input: string;
  repo?: string;
};

const NAME = "[A-Za-z0-9][A-Za-z0-9_.-]*";
const REPO = new RegExp(
  `^(?:https://github\\.com/)?(${NAME}/${NAME})(?:/(?:issues|pull)/\\d+)?/?$`,
);

function splitFirst(text: string): [string, string] {
  const match = /^(\S+)\s*([\s\S]*)$/.exec(text);
  return [match?.[1] ?? "", (match?.[2] ?? "").trim()];
}

export function parseMention(text: string, tasks: Set<string>, defaultTask: string): Mention {
  const cleaned = text
    .replace(/<@[^>]+>/g, " ")
    .replace(/<(https?:\/\/[^|>]+)(?:\|[^>]*)?>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

  const [first, rest] = splitFirst(cleaned);
  const mention: Mention = tasks.has(first)
    ? { task: first, input: rest }
    : { task: defaultTask, input: cleaned };

  const repo = REPO.exec(splitFirst(mention.input)[0])?.[1];

  if (repo !== undefined) {
    mention.repo = repo.replace(/\.git$/, "");
  }

  return mention;
}

async function call(token: string, method: string, body: unknown): Promise<void> {
  const response = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body),
  });

  const result = (await response.json()) as { ok?: boolean; error?: string };

  if (!result.ok) {
    throw new Error(`slack ${method}: ${result.error ?? response.status}`);
  }
}

export function postMessage(
  token: string,
  channel: string,
  threadTs: string,
  text: string,
): Promise<void> {
  return call(token, "chat.postMessage", { channel, thread_ts: threadTs, text });
}

export function addReaction(
  token: string,
  channel: string,
  timestamp: string,
  name: string,
): Promise<void> {
  return call(token, "reactions.add", { channel, timestamp, name });
}
