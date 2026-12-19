# Agent Runner

[![release](https://img.shields.io/github/v/release/qkitzero/agent-runner?logo=github)](https://github.com/qkitzero/agent-runner/releases)

- Claude Code
- Docker
- Cloud Build
- Cloud Run Jobs

```mermaid
flowchart TD
    subgraph gcp[GCP]
        secret_manager[Secret Manager]

        subgraph cloud_build[Cloud Build]
            build_agent_runner(Build agent-runner)
            push_agent_runner(Push agent-runner)
            deploy_agent_runner(Deploy agent-runner)
        end

        subgraph artifact_registry[Artifact Registry]
            agent_runner_image[(agent-runner image)]
        end

        subgraph cloud_run[Cloud Run Jobs]
            agent_runner(Agent Runner)
        end
    end

    subgraph external[External]
        claude(Claude)
    end

    build_agent_runner --> push_agent_runner --> agent_runner_image

    agent_runner_image --> deploy_agent_runner --> agent_runner

    secret_manager --> deploy_agent_runner

    agent_runner --> claude
```
