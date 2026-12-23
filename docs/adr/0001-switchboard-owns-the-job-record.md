# Switchboard owns the job record; the PM session updates it through a tool

A **PM session** does not keep its progress in a file in the repo (the `PROGRESS.md` approach the `/orchestrate` skill uses). Switchboard stores the **job record** itself, and the PM changes it only by calling a tool ("item 3 is now in QA, PR #123"). The app draws the **board** from that record and writes a readable Markdown copy, outside the repo by default and in it only when a project opts in.

We chose this because the board has to be exact and live, and an AI editing a free-form file gets the format wrong in ways the app would then have to guess around. It also keeps a progress file out of repos that don't want one, such as work repos shared with other people.

## Considered Options

- **The PM edits a Markdown file in the repo and the app parses it.** This is how `/orchestrate` works today, and it moves to any tool that can read a file. We rejected it because parsing breaks whenever the AI drifts from the format, every update is a commit (and, here, a PR), and a work repo gets a file nobody asked for.
- **Both write and the app merges them.** Two writers means two truths. Rejected.

## Consequences

- The PM session needs Switchboard's tools to run a job. A plain `claude` session outside Switchboard cannot be a PM session.
- The Markdown copy is output only. Edits made to it are not read back.
