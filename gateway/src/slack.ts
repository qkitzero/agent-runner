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
};

export function parseMention(text: string, tasks: Set<string>, defaultTask: string): Mention {
  const cleaned = text
    .replace(/<@[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

  const match = /^(\S+)\s*([\s\S]*)$/.exec(cleaned);

  if (match && match[1] !== undefined && tasks.has(match[1])) {
    return { task: match[1], input: (match[2] ?? "").trim() };
  }

  return { task: defaultTask, input: cleaned };
}

export async function postMessage(
  token: string,
  channel: string,
  threadTs: string,
  text: string,
): Promise<void> {
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ channel, thread_ts: threadTs, text }),
  });

  const result = (await response.json()) as { ok?: boolean; error?: string };

  if (!result.ok) {
    throw new Error(`slack: ${result.error ?? response.status}`);
  }
}
