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
