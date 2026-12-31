# switchboard.ai — User manual

Everything the app does, one page per subject. **New here? Start with
[Day one](00-day-one.md)** — it is the shortest path through a day of work, and
it links to every other page as you need it.

Every page has a **☰ Contents** link at the top right and another at the
bottom that brings you back here. The `‹` button in the header steps back one
page at a time.

## Start here

| Page | What it covers |
|---|---|
| [Day one](00-day-one.md) | **Start here if you have never seen the app.** Install, open a project, start a session, answer approvals, review and commit — one page, with links to the rest |
| [Getting started](01-getting-started.md) | Installing, first launch, opening your first session |

## Working with sessions

| Page | What it covers |
|---|---|
| [Sessions](02-sessions.md) | Creating, naming, resuming, opening a conversation you had before, what each status word means and dismissing 'waiting', the three looks of the list, suspending, closing sessions, and how sessions read each other's work and send each other messages |
| [The Sessions list](34-sessions-list.md) | What is in the column on the left, from top to bottom: what needs you, your projects with their PMs, running work and your own sessions, and your plain sessions. What a project's heading and a PM's row say and what a click on them does, sessions under other sessions, helpers, moving a project, the keys |
| [The session view](03-session-view.md) | Reading the conversation, folded steps, pictures and mock-ups in replies, Prompt History, sticky notes and waiting notes, the prompt box, detail levels, cost and the context meter |
| [Approvals & autonomy](04-approvals-and-autonomy.md) | Allowing/denying tool use, answering Claude's questions, the four autonomy modes, a project with Claude settings of its own |
| [Slash commands](05-slash-commands.md) | `/clear`, `/compact`, autocomplete, the Clear and Compact buttons, the ⋯ menu |
| [Direct mode](12-direct-mode.md) | How sessions talk to Claude: fixes the `.claude` double-prompt, costs you the terminal |
| [Choosing a model](18-model.md) | Switching a session between Opus, Sonnet and Haiku mid-conversation — the one-click menu on the model name and the fuller `/model` picker, why the tick is sometimes missing, and the effort button that sets how hard the model thinks |
| [Handing work to a fresh session](20-dispatch.md) | Dispatch: ⋯ → Dispatch… and the palette's per-role entries, why a reviewer deliberately does not get your conversation, the task line worth reading before you send it, getting the findings back, where a dispatched session sits in the list and when it closes itself. **Hand to the PM…**: a briefing of a conversation in the PM’s message box, for you to send |
| [Using Codex](23-using-codex.md) | Running OpenAI's Codex in the same Session view: what you need, approvals and Stop, model and effort, what each mode means for Codex, resume, what is different from Claude, and what is not in yet |
| [Switching a session to another AI](25-switching-ais.md) | The AI chip: moving a card from Claude Code to Codex and back, why switching back resumes, the question it asks while a turn is running, and what carries over |
| [PM session settings](32-pm-session-settings.md) | How many worker sessions run at once, their models and permission mode, slowing down near the weekly limit, who checks the work and what happens to it, stage templates and the default one, and the playbook and worker brief in full |
| [Project rules](33-project-rules.md) | What one project does its own way: its stages, who checks and who merges, a start command such as `/start-ticket`, commands for when an item or the whole job is over, a line that lets your own skill move an item on the board, and extra instructions |
| [Work on a session from your phone](27-remote-control.md) | Remote Control: making a session reachable from the Claude app and claude.ai/code, on for every session by default and the setting for that, the phone badge, `/remote-control`, copying its link, turning it off, and who can drive it while it is on |

## Looking at the work

| Page | What it covers |
|---|---|
| [Changes & git](08-changes-and-git.md) | The Changes tab: the four groups, name-first rows, per-file line counts, the branch and push/pull line, filtering, giving a diff its own panel or window, syntax colouring |
| [History](22-history.md) | The History tab: the commit graph and what its lines mean, what a row tells you, opening a commit to see its files and their diffs, branch and tag chips, detached HEAD, commits to pull and push, searching |
| [The Review map](29-review-map.md) | **Early version.** A session's change as a tree of folders, files and the functions that changed, each saying added, modified or removed; folding; clicking a box to open the Changes tab at that change; what it does not do yet |
| [The Explorer](21-files.md) | The activity bar down the left, and browsing the focused session's folder: git badges on files and folders, opening files and arranging them beside your sessions, going to a file by name and searching for text in all of them, making, renaming and deleting files, dragging one into a prompt, what the keyboard does, why the list doesn't update by itself, and the entries it deliberately leaves out |
| [Reading files in the app](15-document-viewer.md) | Opening a file, rendered Markdown, source view, find, reading this manual in the app, what won't be shown |
| [Finding something](16-find.md) | `Ctrl+F` over a session: the find bar, the results list, what it searches that you can't see |

## The window around it

| Page | What it covers |
|---|---|
| [Organizing your workspace](07-workspace.md) | The Sessions list (down the left or across the top), folding it, pop-out windows, layout, arranging cards with one click, the tab's right-click menu, bringing the window to the front |
| [Projects](26-projects.md) | Opening a git repo as a project, putting projects in order, project settings, watching a session's helpers, taking a project out of the list. **The project's PM**: handing it whole jobs, having more than one, making a session a PM and back, the board and its stages, an item's branch, pull request and worktree, its worker sessions and why only a PM starts them, what to do when an item needs you, Pause and Stop, what is closed when an item ends and what is kept, the report, finished jobs |
| [Worktrees](35-worktrees.md) | A branch in a folder of its own: where a project's worktrees are and who works in each, making one, what a new one gets (files copied in, folders shared, a command run first), the "already in use" question, finishing one (update, pull request, merge, remove, clean up), two sessions that want the same port, hiding one |
| [Keyboard & commands](06-keyboard.md) | Shortcuts, the command list, the palette |
| [Notifications](09-notifications.md) | Sounds, who needs you, notices and banners, the announcement voice, when you get told what |
| [Keeping the computer awake](30-keep-awake.md) | The cup in the status bar while sessions work and which sessions it names, why it does not on battery, the one warning at 15%, and the setting that turns it all off |
| [Settings](10-settings.md) | The Settings window (`Ctrl+,`) and what is on each of its eight tabs, the chips that stayed on the title bar, and why |
| [Settings → AIs](24-ais.md) | Which AI new sessions start on, the AIs found on this computer and whether they are signed in, Log in, installing the ones not found, and adding another AI |
| [MCP servers](17-mcp-servers.md) | `/mcp`: what tools a session is wired to, which scope each comes from, adding and removing them, and why one is waiting on you |

## When something is wrong

| Page | What it covers |
|---|---|
| [Troubleshooting](11-troubleshooting.md) | The Help menu; when a session won't start, hangs, or vanishes; sending a problem report; asking for a feature |
| [Is it me or is it them?](14-provider-status.md) | The status dot, provider incidents, and the "several sessions just hit errors" strip |
| [When it feels slow](19-performance.md) | The performance summary (`Ctrl+Shift+P`), the detailed capture switch in Settings, what it records and what it never touches, and how to send the file |
| [What the update changed](36-what-changed.md) | For somebody who used 0.9.1 or older: what looks or works differently now. And from 0.8.167 or 0.9.0: what became of your PMs, their jobs, your groups and the sessions that other sessions had started, and how to go back |
| [Updates](13-updates.md) | When it checks for a new version, what the release box offers, what Skip means, beta releases |
