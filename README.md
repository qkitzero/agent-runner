# Agent Runner

[![release](https://img.shields.io/github/v/release/qkitzero/agent-runner?logo=github)](https://github.com/qkitzero/agent-runner/releases)

- Claude Code
- Slack
- GitHub App
- TypeScript
- Docker
- Cloud Build
- Cloud Run
- Cloud Run Jobs

```mermaid
flowchart TD
    subgraph gcp[GCP]
        secret_manager[Secret Manager]

        subgraph cloud_build[Cloud Build]
            build_agent_runner(Build agent-runner)
            push_agent_runner(Push agent-runner)
            deploy_agent_runner(Deploy agent-runner)

            build_agent_runner_gateway(Build agent-runner-gateway)
            push_agent_runner_gateway(Push agent-runner-gateway)
            deploy_agent_runner_gateway(Deploy agent-runner-gateway)
        end

        subgraph artifact_registry[Artifact Registry]
            agent_runner_image[(agent-runner image)]
            agent_runner_gateway_image[(agent-runner-gateway image)]
        end

        subgraph cloud_run[Cloud Run]
            agent_runner_gateway(Agent Runner Gateway)
        end

        subgraph cloud_run_jobs[Cloud Run Jobs]
            agent_runner(Agent Runner)
        end
    end

    subgraph external[External]
        claude(Claude)
        slack(Slack)
        github(GitHub)
    end

    build_agent_runner --> push_agent_runner --> agent_runner_image
    build_agent_runner_gateway --> push_agent_runner_gateway --> agent_runner_gateway_image

    agent_runner_image --> deploy_agent_runner --> agent_runner
    agent_runner_gateway_image --> deploy_agent_runner_gateway --> agent_runner_gateway

    secret_manager --> deploy_agent_runner
    secret_manager --> deploy_agent_runner_gateway

    slack --> agent_runner_gateway --> agent_runner
    agent_runner --> claude
    agent_runner --> slack
    agent_runner_gateway --> github
    agent_runner --> github
```
