#!/bin/bash
# Builtiz session start: prints where dev stands and the open pull requests, so a session starts from today's state
# without being told. Read-only, and it never stops a session from starting.
#
# Claude Code runs a repository's hooks only in a session with that one repository. A cloud session with several
# repositories, or a cloud thread in a Project, skips this; the builtiz-start skill does the same steps there.
set -u
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
# Never wait on a password or passphrase prompt: a session start has no one to answer it.
export GIT_TERMINAL_PROMPT=0 GH_PROMPT_DISABLED=1
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=10}"

# macOS has no `timeout` by default, so it is used only where it exists.
limit() { if command -v timeout >/dev/null 2>&1; then timeout 15 "$@"; else "$@"; fi; }

echo "Builtiz session start (.claude/hooks/session-start.sh):"
if limit git fetch -q origin dev 2>/dev/null; then
  behind=$(git rev-list --count HEAD..origin/dev 2>/dev/null || echo "?")
  echo "- On $(git rev-parse --abbrev-ref HEAD 2>/dev/null), $behind commits behind origin/dev. Newest on dev:"
  git log --oneline -5 origin/dev 2>/dev/null | sed 's/^/    /'
else
  echo "- Could not fetch dev, so what follows may be old."
fi

# This text starts the session, so a title or branch name written by someone outside the repo is never printed:
# once the repo is public, anyone can open a pull request.
if command -v gh >/dev/null 2>&1 && prs=$(limit gh api 'repos/builtiz/builtiz/pulls?state=open&per_page=100' \
  --jq '.[] | if (.author_association | IN("OWNER", "MEMBER", "COLLABORATOR"))
    then "    #\(.number) \(.title) [\(.head.ref)]\(if .draft then ", draft" else "" end)"
    else "    #\(.number), from outside the repo (title not shown)" end' 2>/dev/null); then
  echo "- Open pull requests:"
  echo "${prs:-    none}"
else
  echo "- Open pull requests were not listed (no gh, or GitHub did not answer): run the builtiz-start skill."
fi
echo "- Next: read Now and Next in docs/PROGRESS.md and the Decision Register's newest rows (builtiz-start, steps 3 to 5)."
exit 0
