const METADATA_TOKEN_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

export type JobTarget = {
  projectId: string;
  region: string;
  jobName: string;
};

async function accessToken(): Promise<string> {
  const response = await fetch(METADATA_TOKEN_URL, {
    headers: { "metadata-flavor": "Google" },
  });

  if (!response.ok) {
    throw new Error(`metadata: ${response.status}`);
  }

  const result = (await response.json()) as { access_token: string };
  return result.access_token;
}

export async function runJob(target: JobTarget, env: Record<string, string>): Promise<void> {
  const url = `https://run.googleapis.com/v2/projects/${target.projectId}/locations/${target.region}/jobs/${target.jobName}:run`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      overrides: {
        containerOverrides: [
          {
            env: Object.entries(env).map(([name, value]) => ({ name, value })),
          },
        ],
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`jobs.run: ${response.status} ${await response.text()}`);
  }
}
