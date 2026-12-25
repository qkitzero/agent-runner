import { createPrivateKey, createSign, type KeyObject } from "node:crypto";

const API = "https://api.github.com";

export type GithubApp = {
  appId: string;
  privateKey: KeyObject;
};

export function loadGithubApp(appId: string, encodedKey: string): GithubApp {
  return {
    appId,
    privateKey: createPrivateKey(Buffer.from(encodedKey, "base64").toString("utf8")),
  };
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function appJwt(app: GithubApp, nowSeconds: number): string {
  const unsigned = [
    encode({ alg: "RS256", typ: "JWT" }),
    encode({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: app.appId }),
  ].join(".");

  const signature = createSign("RSA-SHA256").update(unsigned).sign(app.privateKey, "base64url");

  return `${unsigned}.${signature}`;
}

async function request<T>(jwt: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "agent-runner-gateway",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (!response.ok) {
    throw new Error(`github ${method} ${path}: ${response.status}`);
  }

  return (await response.json()) as T;
}

export async function createRepoToken(
  app: GithubApp,
  repo: string,
  nowSeconds: number,
): Promise<string> {
  const jwt = appJwt(app, nowSeconds);
  const name = repo.split("/")[1] ?? "";

  const installation = await request<{ id: number }>(jwt, "GET", `/repos/${repo}/installation`);

  const token = await request<{ token: string }>(
    jwt,
    "POST",
    `/app/installations/${installation.id}/access_tokens`,
    {
      repositories: [name],
      permissions: { contents: "write", pull_requests: "write", issues: "read" },
    },
  );

  return token.token;
}
