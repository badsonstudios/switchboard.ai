# Switchboard

One desktop app that hosts many AI coding-agent sessions side by side. This glossary is the language for the things a user sees and talks about in it.

## Language

### Running parallel work

**Operator**:
The one session that sits above every **project**. The user tells it what they want; it passes requests to the **PM sessions** and reports back. It plans no work itself and never changes code.
_Avoid_: CTO, orchestrator, manager, dispatcher

**PM session**:
A session with the **PM role** turned on. It takes a **job**, splits it into **items**, and hands them out to **worker sessions**, which it then manages.
_Avoid_: orchestrator, manager session, project manager session

**PM role**:
The switch that makes an ordinary session a **PM session**. It is a role on a session, not a separate kind of session.
_Avoid_: PM mode, orchestrator kind

**Worker session**:
A session a **PM session** started to work on one **item**. Always say "worker session" in full, because a bare "worker" means a Claude subagent.
_Avoid_: worker (alone), started session, child session

**Job**:
The whole piece of work handed to a **PM session**, such as a list of tickets, "the next 10 tickets", or a free-form goal.
_Avoid_: task, run, batch, queue

**Item**:
One piece of a **job**, worked by one **worker session** at a time.
_Avoid_: task, ticket (unless it really is a GitHub issue), subtask

**Playbook**:
The built-in, user-editable instructions every **PM session** follows for running a **job**.
_Avoid_: strategy, orchestrate skill

**Worker brief**:
The built-in, user-editable instructions every **worker session** follows for working an **item**.
_Avoid_: worker contract, worker prompt

**Project rules**:
A **project**'s own additions to the **playbook** and the **worker brief**, layered on top of them.
_Avoid_: project playbook, overrides

**Start command**:
An optional command in a **project**'s **project rules**, such as `/start-ticket {item}`, that a **worker session** runs on its **item** in place of the **worker brief**. When one is set, that command's own workflow decides how the item is done, including its PR and merge.
_Avoid_: kickoff, entry skill

**Stage**:
Where an **item** is in its life, such as Queued, Working, QA, PR or Done. An item can move back to an earlier stage, as when QA sends it back to implementation.
_Avoid_: status (a session already has a status), step, phase

**Done**, **Failed**, **Cancelled**:
The three ways an **item** ends. Done means it reached the last **stage**; Failed means a **worker session** could not finish it even after one retry; Cancelled means the user dropped it.
_Avoid_: closed, complete, abandoned

**Finished job**:
A **job** whose **items** have all ended (**Done**, **Failed** or **Cancelled**). Its **PM session** stays open; giving it a new job moves this one to its past jobs.
_Avoid_: closed job, completed job

**Needs you**:
A flag on an **item** that is stuck until the user acts, such as a sign-in, a question or a decision. It sits on top of the item's **stage**; it is not a stage of its own.
_Avoid_: blocked (as a stage), waiting

**Stage template**:
A named, user-editable list of **stages** that a **job** uses.
_Avoid_: workflow, pipeline

**Job record**:
Switchboard's own account of a **job**: its **items**, their **stages** and what each **worker session** is doing. The **board** is drawn from it.
_Avoid_: progress file, PROGRESS.md

**Board**:
The view of a **job record**: one row or card per **item**, showing its **stage**, its **worker session** and what it is working on. It can be drawn as a list or as columns, one per **stage**.
_Avoid_: dashboard, kanban, mission control

### Where work happens

**Project**:
A git repository opened once in Switchboard, with its **worktrees** under it.

**Worktree**:
A separate checkout of a **project**'s repository on its own branch, so several sessions can change the code at once without colliding.
