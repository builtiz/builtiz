# Working beside other sessions

As of 13 Dec 2026. Several Claude sessions may work on this repo at once, each in its own worktree. On 25 and 26 Nov they collided:
- two pull requests both created migration 0010;
- sessions stopped each other's demo servers to free a port;
- two sessions pushed to one branch;
- a pull request merged before the one it depended on.

These rules keep that from happening again.

- **Start from `dev` as it is now.** Fetch it and list the open pull requests and the files they change before you design or write anything: the `builtiz-start` skill does both.
- **A coordination note when two or more pull requests are open.** It names, for each:
  - the branch;
  - the session that owns it;
  - what it depends on;
  - the merge order.

  It lives in the notes folder of the session that coordinates; every session reads it before it merges, rebases, pushes or starts a server.
- **One writer per branch.** Never push to a branch another session owns. Ask that session through the coordinator instead.
- **Work on shared files goes one pull request at a time.** `apps/web/lib/site-*.ts`, `apps/web/proxy.ts`, `packages/db/src/schema.ts` and the connector contract are shared. A later pull request that touches the same files waits for the earlier one to merge.
- **Trial-merge before asking for a merge:** `git merge-tree --write-tree origin/dev <branch>` shows conflicts without touching a branch.
- **After the pull request before yours merges,** bring `dev` into yours. Then run the full checks and the hand check again before marking it ready. "Mergeable" plus an old green run proves nothing about the combination.
- **A rebase after a squash merge** uses `git rebase --onto origin/dev <the old base's last commit>`. A plain rebase replays the squashed commits as conflicts.
- **Migrations:** the number goes to whichever pull request merges first (`packages/db/CLAUDE.md`).
- **Own ports and databases.** Each session picks free ports and its own test and demo databases, and writes them in its hand-over note. A review agent that runs the tests gets its own database too: one sharing yours empties tables mid-run (20 false failures in #46), so call a failure unrelated only after a clean run on a database of its own.
- **Never stop a process you did not start.** If a port is taken, choose another. Stop your own servers by the port you gave them, never by a name pattern that matches other sessions' processes.
- **Only the founder merges.** A session marks its pull request ready when CI is green and the reviews are quiet; the coordinator brings it to him with the merge order. Merges go one at a time, each on a head level with `dev`, after the last merge's after-deploy check is green (`docs/testing.md`, rules 1 and 2).
