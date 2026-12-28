FROM mcr.microsoft.com/devcontainers/typescript-node:26-bookworm

# mercurial: the tool this extension drives
# the rest:  lets the integration tests run a downloaded VS Code headlessly
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    mercurial \
    xvfb \
    xauth \
    dbus \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libatspi2.0-0 \
    libcups2 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnss3 \
    libsecret-1-0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxkbcommon0 \
    libxkbfile1 \
    libxrandr2 \
  && rm -rf /var/lib/apt/lists/*

# For coding agents (and people): fast search, and GitHub's CLI from its own package source, as Debian's is old.
# Debian names fd "fdfind", so link the usual name. jq, tree, curl and the like are already in the base image
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && chmod 644 /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends \
    fd-find \
    gh \
    ripgrep \
  && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
  && rm -rf /var/lib/apt/lists/*

# Installed as node, which owns the global npm folder. Keep in step with "packageManager" in package.json
RUN su node -c "npm install -g pnpm@12.31.0"

# Mount points for the volumes: a new volume copies its ownership from here, otherwise it is root's
RUN install -d -o node -g node -m 700 /home/node/.claude /home/node/.config /home/node/.config/gh /commandhistory

# Bash history goes in its volume, saved after every command so that a killed terminal loses nothing
RUN printf '%s\n' \
    'HISTFILE=/commandhistory/.bash_history' \
    'PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }history -a"' \
  >> /home/node/.bashrc
