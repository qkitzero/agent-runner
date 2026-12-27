import { createAppAuth } from "@octokit/auth-app";
import { request } from "@octokit/request";

export type GithubApp = {
  appId: string;
  privateKey: string;
};

export function createRepoTokenIssuer(app: GithubApp) {
  const auth = createAppAuth({ appId: app.appId, privateKey: app.privateKey });

  return async function createRepoToken(repo: string): Promise<string> {
    const [owner = "", name = ""] = repo.split("/");

    const { data: installation } = await request("GET /repos/{owner}/{repo}/installation", {
      owner,
      repo: name,
      request: { hook: auth.hook },
    });

    const { token } = await auth({
      type: "installation",
      installationId: installation.id,
      repositoryNames: [name],
      permissions: { contents: "write", pull_requests: "write", issues: "read" },
    });

    return token;
  };
}
