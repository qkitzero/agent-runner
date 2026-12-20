export type Config = {
  signingSecret: string;
  botToken: string;
  allowedUsers: Set<string>;
  projectId: string;
  region: string;
  jobName: string;
  tasks: Set<string>;
  defaultTask: string;
  port: number;
};

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function list(value: string): Set<string> {
  return new Set(value.split(/[^A-Za-z0-9]+/).filter((item) => item !== ""));
}

export function loadConfig(env: Env, taskNames: string[]): Config {
  const tasks = new Set(taskNames);
  const defaultTask = required(env, "DEFAULT_TASK");

  if (!tasks.has(defaultTask)) {
    throw new Error("DEFAULT_TASK must be an existing task");
  }

  return {
    signingSecret: required(env, "SLACK_SIGNING_SECRET"),
    botToken: required(env, "SLACK_BOT_TOKEN"),
    allowedUsers: list(required(env, "SLACK_ALLOWED_USERS")),
    projectId: required(env, "JOB_PROJECT"),
    region: required(env, "JOB_REGION"),
    jobName: required(env, "JOB_NAME"),
    tasks,
    defaultTask,
    port: Number(env["PORT"] ?? "8080"),
  };
}
