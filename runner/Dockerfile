FROM golang:1.27-bookworm AS go
FROM node:24-bookworm-slim AS node
FROM debian:bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.353

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential ca-certificates curl git jq \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
        -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
        > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/ /usr/local/
COPY --from=go /usr/local/go/ /usr/local/go/

RUN useradd --create-home --shell /bin/bash agent \
    && mkdir -p /workspace \
    && chown agent:agent /workspace

USER agent
ENV HOME=/home/agent
ENV PATH=/home/agent/.local/bin:/home/agent/go/bin:/usr/local/go/bin:$PATH
ENV LANG=C.UTF-8
ENV DISABLE_AUTOUPDATER=1

RUN curl -fsSL https://claude.ai/install.sh | bash -s ${CLAUDE_CODE_VERSION}

RUN git config --global user.name "agent-runner" \
    && git config --global user.email "agent-runner@users.noreply.github.com" \
    && git config --global credential.https://github.com.helper "" \
    && git config --global --add credential.https://github.com.helper "!gh auth git-credential"

COPY --chown=agent:agent runner/claude/ /home/agent/.claude/
COPY --chown=agent:agent tasks/ /app/tasks/
COPY --chown=agent:agent runner/entrypoint.sh /app/entrypoint.sh

WORKDIR /workspace
ENTRYPOINT ["/app/entrypoint.sh"]
