#!/bin/sh
# A PostToolUse hook on Bash (.claude/settings.json). `next build` and `next dev` rewrite the `.next/` type imports in
# apps/web/next-env.d.ts (`./.next/types/…` against `./.next/dev/types/…`), a change not meant to be committed. After
# each shell command, this puts the file back as git's index has it, but only when every changed line is one of those
# imports: a hand edit, a stash, a reset or a staged change is left alone. Reading takes no lock on git's index, so it
# never collides with a commit running beside it.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
file=apps/web/next-env.d.ts
changed=$(git --no-optional-locks diff -U0 -- "$file" 2>/dev/null | grep -E '^[-+]' | grep -Ev '^(\+\+\+|---) ')
[ -n "$changed" ] || exit 0
printf '%s\n' "$changed" | grep -qv '\.next/' && exit 0
git checkout -- "$file" 2>/dev/null
exit 0
