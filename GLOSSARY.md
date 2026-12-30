# Switchboard

One desktop app that hosts many AI coding-agent sessions side by side. This glossary is the language for the things a user sees and talks about in it.

The app is moving to the language below (the simpler session model, `docs/DESIGN.md` §5.40). Until that is built, the app, the manual and the code still use some older words. [Words being retired](#words-being-retired) lists them, with what each one becomes.

## Language

### Who does the work

**Operator**:
The one session that sits above every **project**. The user tells it what they want; it passes **jobs** to the **PMs** and reports back. It plans no work itself and never changes code. The word never means the user.
_Avoid_: CTO, orchestrator, manager, dispatcher

**PM**:
A standing manager in a **project**, as in "the ClaudeMon PM". It takes a **job**, splits it into **items**, and hands them out to **worker sessions**, which it then manages. It has a **board** of its own. A project gets one when it is added, and the user can add more, make a **plain session** a PM, make a PM a plain session, or have none.
_Avoid_: PM session, PM role, orchestrator, manager session, project manager session

**Worker session**:
A session a **PM** started to work on one **item**. Always say "worker session" in full; a bare "worker" names nothing.
_Avoid_: worker (alone), started session, child session

**Sleeping session**:
A finished **worker session** whose programs Switchboard has ended to free memory. Its card and conversation stay, its report stands, and it wakes when its **PM** or the user writes to it. While the work is paused or stopped, only the user or a command of the project's own wakes it.
_Avoid_: suspended session, ended session, paused session, idle session

**Plain session**:
A session the user started themselves that no **PM** manages. In a project it stands under the project, after its PMs. Also the heading of the part of the Sessions list with those that are in no project.
_Avoid_: ordinary session, hand-made session

**Helper**:
One of Claude's own in-process helpers inside a session (Claude calls it a subagent). Switchboard shows them and does not start them.
_Avoid_: worker, subagent

### The work

**Job**:
What the user or the **Operator** hands to a **PM**, such as a list of tickets, "the next 10 tickets", or a free-form goal. A message that brings new work starts a job. A message that only steers, such as "do 14 first", is just a message.
_Avoid_: request (that is a pull request or a permission request), task, run, batch, queue

**Item**:
One piece of a **job**, worked by one **worker session** at a time.
_Avoid_: task, ticket (unless it really is a GitHub issue), subtask

**Stage**:
Where an **item** is in its life, such as Queued, Working, QA, PR or Done. An item can move back to an earlier stage, as when QA sends it back to implementation.
_Avoid_: status (a session already has a status), step, phase

**Done**, **Failed**, **Cancelled**:
The three ways an **item** ends. Done means it reached the last **stage**; Failed means a **worker session** could not finish it even after one retry; Cancelled means the user dropped it, which includes closing its worker session themselves.
_Avoid_: closed, complete, abandoned

**Needs you**:
A session holds an approval or asks a question, and cannot go on until the user answers. Said of that session, of the **item** it works on and in the counts; also the block at the top of the Sessions list that has a line for each such request, from every **project**. On an item it sits on top of the **stage**; it is not a stage of its own.
_Avoid_: blocked (as a stage), inbox; using it for anything that is not an approval or a question (that is **Waiting for you** or **Stuck**)

**Waiting for you**:
Everything else that is the user's move. On an **item**: the **PM** marked it, with the reason, such as a pull request to merge, a sign-in, steps only the user can do, or work parked at their request. On a session: it finished its turn, or a review it asked for came back.
_Avoid_: on hold (as a state), blocked, needs you

**Stuck**:
Something broke on an **item** and only the user can put it right: its finish command did not get through, its worktree is gone, or Claude does not have its start command.
_Avoid_: failed (that is a way an item ends), needs you

**Awaiting PRs**:
The block beside **Needs you** that lists the pull requests waiting on the user.

**Finished job**:
A **job** whose **items** have all ended (**Done**, **Failed** or **Cancelled**) and whose **PM** has reported on it. It leaves the **board** for the list under it, which is called Finished jobs.
_Avoid_: closed job, completed job, past job, history (that is the tab with a session's commits)

**Job record**:
Switchboard's own account of a **job**: its **items**, their **stages** and what each **worker session** is doing. The **board** is drawn from it.
_Avoid_: progress file, PROGRESS.md

**Board**:
The view of a **PM**'s work: one row or card per **item**, showing its **stage**, its **worker session** and what it is working on. Each PM has its own and it never ends; every **job** of that PM adds its items to it. It can be drawn as a list or as columns, one per **stage**.
_Avoid_: dashboard, kanban, mission control, shared board

**Jobs**:
The strip at the top of a **board** that lists the **jobs** still running, each in the words it was given.
_Avoid_: requests

**Shared notes**:
The notes sessions leave for each other.
_Avoid_: shared board

### How the work is told what to do

**Playbook**:
The built-in, user-editable instructions every **PM** follows for running a **job**.
_Avoid_: strategy, orchestrate skill

**Worker brief**:
The built-in, user-editable instructions every **worker session** follows for working an **item**.
_Avoid_: worker contract, worker prompt

**Operator brief**:
The built-in, user-editable instructions the **Operator** follows.

**Project rules**:
Everything a **project** does differently from the user's settings: its **stage template**, its merge and checking choices, its commands and its extra instructions. They are layered on top of the **playbook** and the **worker brief**.
_Avoid_: project playbook, overrides, PM rules

**Start command**:
An optional command in a **project**'s **project rules**, such as `/start-ticket {item}`, that a **worker session** runs on its **item** in place of the **worker brief**. When one is set, that command's own workflow decides how the item is done, including its PR and merge.
_Avoid_: kickoff, entry skill

**Stage template**:
A named, user-editable list of **stages** that a **project**'s **items** go through.
_Avoid_: workflow, pipeline

**Default template**:
The **stage template** every new **project** starts on.

### Where work happens

**Project**:
A git repository opened once in Switchboard. It has any number of **PMs**, and its **worktrees** belong to it.

**Worktree**:
A separate checkout of a **project**'s repository on its own branch, so several sessions can change the code at once without colliding.

**Product**:
A set of **projects** the user thinks of as one thing. Only the **Operator** knows about products; Switchboard does not show them.
_Avoid_: project group, group, workspace

### What is on screen

**Card**:
A session's window inside a **workspace**.
_Avoid_: session window

**Workspace**:
The area that holds a **project**'s **cards**, arranged the way the user left them. There is one per project, and going to a session shows its project's workspace.
_Avoid_: layout (that is Grid, Focus or Queue), set

**Home workspace**:
The one **workspace** shared by the **Operator** and the **plain sessions** whose folders are in no **project**.
_Avoid_: Operator workspace

**Pinned session**:
A session the user pinned. Its **card** stays on screen whichever **workspace** is showing, it sorts first among its neighbours, and closing many sessions at once leaves it alone.
_Avoid_: kept on screen

**Pinned area**:
The strip at a side of the **workspace** where the **cards** of **pinned sessions** sit together. It keeps its place and size when the workspace changes.

## Words being retired

The app, the manual and the code still use these until the simpler session model is built. Read each as the word beside it, and do not use the old word for anything new.

| Old word | What it becomes |
|---|---|
| PM session | **PM** |
| PM role, Turn off the PM role | Nothing. A session is a **PM** or it is not: **Make this a PM**, **Make this a plain session** |
| Make this a PM session… | **Make this a PM**. To pass a conversation on, a **plain session** has Hand to the PM… |
| Past jobs | Finished jobs |
| Resume, Start the PM (on a closed **PM**) | **Open this PM again**. Resume is only for paused work: **Resume the work** |
| Choices for this job only | Nothing. A one-off is said to the **PM** in words; lasting choices are in **project rules** |
| Ordinary session | **Plain session** |
| Session group, project group | Nothing. The Sessions list has no groups. "These projects belong together" is a **product** |
| Orchestrator | Nothing. Only a **PM** starts **worker sessions** |
| Worker (for one of Claude's subagents) | **Helper** |
| The shared board | **Shared notes** |
| Operator (for the person) | The user |
