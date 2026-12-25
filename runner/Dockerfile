FROM debian:bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.353

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git jq \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /bin/bash agent \
    && mkdir -p /workspace \
    && chown agent:agent /workspace

USER agent
ENV HOME=/home/agent
ENV PATH=/home/agent/.local/bin:$PATH
ENV LANG=C.UTF-8
ENV DISABLE_AUTOUPDATER=1

RUN curl -fsSL https://claude.ai/install.sh | bash -s ${CLAUDE_CODE_VERSION}

COPY --chown=agent:agent runner/claude/ /home/agent/.claude/
COPY --chown=agent:agent tasks/ /app/tasks/
COPY --chown=agent:agent runner/entrypoint.sh /app/entrypoint.sh

WORKDIR /workspace
ENTRYPOINT ["/app/entrypoint.sh"]
