# Issue 2145: text around a slash command, and where the report-back instruction goes

**Measured 2026-12-22, PATH CLI 2.1.356, Windows 11, Dan's subscription.**
Probe: `spike/probes/2145/probe-slash-args.mjs` (+ `stub-bus.mjs`); full output
in `spike/probes/2145/captures/`. 16 short turns, `--model haiku --effort low`.
Launched as the app launches it: `claude.cmd` under `cmd.exe`, the flags of
`providers/claude.ts` `buildSpawn`, the user envelope of `userMessage()`, and a
stub MCP server named `switchboard` whose `report_to_orchestrator` only writes
to a file. Code quoted as "source" was read in the VS Code extension's
**2.1.332** binary (PATH is bytecode); every such behaviour the app would rely
on was also seen on 2.1.356 unless this note says otherwise.

## The answers

| # | Question | Measured |
|---|---|---|
| 1 | `/start-ticket 1`, blank line, paragraph | **The command runs, and everything after its name is its arguments**, paragraph and newlines included. `$ARGUMENTS` = `1\n\n<paragraph>`. **`$1` is the SECOND word** (`$0` is the first), so `$1` became the paragraph's first word |
| 2 | Paragraph first, then `/start-ticket 2` | **The CLI does not run it.** The message goes to the model as plain text. Haiku then chose to call the `Skill` tool itself, so it looked as if it had worked: that is the model's choice, not a contract |
| 3 | In the appended system prompt instead | **Works.** `--append-system-prompt-file <file>` holds with all the app's flags; the model saw it during the slash command and reported exactly once. **The text is recorded with the conversation**: a resume keeps the FIRST text whatever the new launch passes, until a compaction, which switches to the current launch's text |
| 4 | A second message straight after | **A slash command waits and gets its own later turn. A plain message is folded into the running turn.** `result.user_message_uuids` says which messages a result answers |
| 5 | Command file or skill | **Same**, for arguments and placeholders. A skill's text only gains a `Base directory for this skill: …` line |
| 6 | The command does not exist | **Nothing says so.** The text goes to the model as an ordinary prompt and the turn ends `result:success`, `is_error:false`. Tell them apart by the echoed user message, or check the name first (below) |

**Recommendation: put the report-back text in the appended system prompt, by
file, on every launch of that session including a resume. The first message is
the command alone.** Details at the end.

## 1. Arguments

What the CLI recorded as the expanded command (`captures/args.txt`):

```
ALL<<1

[switchboard: this session was started by another session, "Probe", … like any other.]>>
ZERO<<1>>
ONE<<[switchboard:>>
```

- `$0` is the first word and `$1` the second. With no second word, `$1` stays
  in the text **literally** (`/start-ticket 2` alone gave `ONE<<$1>>`). A
  project whose command says `$1` for the ticket number is already broken on
  this CLI. Not ours to fix, but worth a line in the manual page.
- A command with **no placeholder** gets the arguments appended
  (`captures/extra.txt`): `Reply with …\n\n\nARGUMENTS: 1\n\n<paragraph>`.
- The model did obey the report-back text delivered this way (one report). The
  problem is what else it touches: a command that says "work on ticket
  $ARGUMENTS" or runs `gh issue view $ARGUMENTS` gets seven lines of our text,
  with quotes and parentheses in it, where it expects a number.

## 2. Paragraph first

The replayed user message is the raw text, with no `<command-name>` wrapper,
and then:

```
assistant tool_use Skill {"skill":"start-ticket","args":"2"}
```

The model can decline, reword the arguments, or do the work without the
command. **The command must be the first thing in the message.**

## 3. The appended system prompt

Session started with `--append-system-prompt-file first.txt` ("The probe
codeword is WALRUS." plus `workerPreamble()`), first message `/start-ticket 1`
(`captures/system.txt`):

```
user replay  <command-name>/start-ticket</command-name> <command-args>1</command-args>
assistant    tool_use mcp__switchboard__report_to_orchestrator {"outcome":"done",…}
assistant    ALL<<1>> …
stub bus: 1 report(s)
```

Then, asking for the codeword:

| Launch | Answer |
|---|---|
| `--resume`, no flag | `WALRUS` |
| `--resume` + a file saying PELICAN | `WALRUS`: the new text is ignored |
| same process, after `/compact` | `PELICAN`: the new text took over |
| a session started WITHOUT the flag, `--resume` + a file | `NONE`: ignored |

This is `--system-prompt-snapshot`, on by default. `--help`: "every later
request and resume sends the record as-is, even when a later launch passes
different text, until the conversation is compacted."

**What the app must pass on resume: the same flag with the same text, every
time.** Leaving it out works until the first compaction, and then the
instruction should be gone (inferred from the PELICAN row and `--help`; the
exact "no flag, then compact" case was not run). Long worker sessions compact.

Four things about the flag:

- **A missing file stops the session from starting**: exit 1, `Error: Append
  system prompt file not found: …`. Write the file before every launch, and
  drop the flag if the write fails (fail-open).
- **Use the `-file` form.** The app launches `claude.cmd`, and `win-cmd.ts`
  throws for a double quote or a newline in an argument. `workerPreamble()`
  has double quotes.
- **It lives beside a person's own `--append-system-prompt`** (their extra
  options, issue 1651): both texts were in force.
- **It does not live beside a second `--append-system-prompt-file`**: the last
  one wins. Extra options are appended last, so a person's own would silently
  replace ours. That option is not on the deny-list in
  `shared/claude-extra-args.ts` today.

## 4. A second message

One session: `/slow-ticket 1` (runs `sleep 8`), `/finish-ticket 1` written
right behind it, then a plain message and `/finish-ticket 2` while the sleep
was running (`captures/queue.txt`):

```
 7.0s -> /slow-ticket 1
 7.0s -> /finish-ticket 1
11.3s -> The codeword is OTTER.
11.3s -> /finish-ticket 2
16.7s <- user replay  The codeword is OTTER.        (inside the slow turn)
17.5s <- RESULT  SLOWDONE<<1>> OTTER                (answers: slow, OTTER)
18.1s <- RESULT  FINISHED<<1>>                      (answers: finish 1)
18.8s <- RESULT  FINISHED<<2>>                      (answers: finish 2)
```

So a finish command sent to a busy session is safe: it waits, runs as a
command, and has its own `result`. Two exact signals for "the finish command is
over", both keyed on the `uuid` the app put on the message:

- `result.user_message_uuid` / `user_message_uuids`: the messages it answers.
- `command_lifecycle { command_uuid, state }`: `queued`, `started`, `completed`.

**Do not take "the next `result`" as the finish command's**: it may belong to
the turn already running. And `completed` or `success` means the turn ended,
not that the command achieved its aim; a finish command that failed or asked a
question also ends `success`.

## 5. Command file or skill

`/start-skill 1` + paragraph, the same body as the command file
(`captures/queue.txt`), gave the same three values:
`ALL<<1…Second paragraph, for the skill.>>`, `ZERO<<1>>`, `ONE<<Second>>`. The
replayed user message has the same `<command-name>` wrapper. Commands and
skills are also one list in `initialize.commands`, with nothing to tell them
apart.

## 6. A command that does not exist

Three tries (`/start-tickt 3`, `/zzz-nothing-like-it 4` + paragraph, and
`/start-tickets-for-real 1` as a session's first message) all went to the
model:

```
user replay  /start-tickt 3                          <- raw text, not wrapped
assistant    Did you mean `/start-ticket 3`? The command you typed, `/start-tickt`, isn't installed here…
RESULT success is_error=false
```

The CLI adds a hidden `unknown_command_fallback` note (visible in the
transcript, not on the stream). `local_command_outcome: {kind:"unknown"}`,
which source has for another path, never appeared. With the report-back text in
the system prompt, the third session spent five steps looking for the command
and then **did report `blocked`**. That was the model being sensible; another
could as easily have tried to do the ticket without the command.

What the app can rely on:

1. **Before sending**, ask for the list. An `initialize` control request on a
   fresh process answered in 576 ms, with no message sent, and its `commands`
   held every project command and skill (`{name, description, argumentHint,
   source, …}`). `system:init.slash_commands` has it too, but only arrives once
   the first message has started (about 4.5 s in), which is too late.
2. **After sending**, look at the replayed user message with our `uuid`: a
   command that ran is `<command-message>…<command-name>/start-ticket</command-name>…`;
   one that did not is our own text, unchanged.

## Recommendation for step 3

1. **First message = the start command, nothing else**: `/start-ticket 1`.
2. **The report-back text goes in a per-session file**, passed as
   `--append-system-prompt-file <file>` from `buildSpawn`, before the person's
   extra options.
3. **Persist that the session has one, and rewrite and pass the same file on
   every relaunch and resume.** Compaction picks up whatever the current launch
   passed.
4. **Decide it at the first start.** The text cannot be added to, or changed
   in, a conversation that already exists (until it compacts).
5. **Reword it.** `workerPreamble()` says "to do the task above"; in a system
   prompt there is nothing above. It should also say the report is for the
   start command's work, and that later commands (the finish command) are not
   reported again. That wording is untested.
6. **Refuse `--append-system-prompt-file` in the extra options**, or merge it.
7. **Check the command name against `initialize.commands` before sending**, and
   flag "Needs you" when it is missing, instead of letting the model improvise.
8. **Wait for the finish command by `uuid`**, not by the next `result`.

An ordinary task without a start command can keep `startPrompt()` as it is.

## Not measured

- One run per case, on the cheapest model. The CLI's side (arguments, queueing,
  resume) is mechanical; "the model reported once" is n = 1 for each delivery.
- `/clear` and a fork: both make a new conversation id, and whether the record
  follows was not checked.
- Remote Control. Source refuses `--append-system-prompt` together with the
  `-file` form "in a Remote Control session". Both started fine here with
  Remote Control off; the app turns it on later by a control request. It was
  left off so that no test session registered on Dan's account.

## Re-running

```
node spike/probes/2145/probe-slash-args.mjs flags    # free, 3 s
node spike/probes/2145/probe-slash-args.mjs args     # 5 turns, ~25 s
node spike/probes/2145/probe-slash-args.mjs system   # 5 turns, ~32 s
node spike/probes/2145/probe-slash-args.mjs queue    # 4 turns, ~26 s
node spike/probes/2145/probe-slash-args.mjs extra    # 2 turns, ~15 s
```

Each makes `C:/tmp/sb-2145-<scenario>` (it refuses to reuse one) and may run
beside the others. Afterwards delete that folder and its transcripts,
`~/.claude/projects/C--tmp-sb-2145-<scenario>`. After this run both were
deleted and `claude agents --json` listed the same ten sessions as before.
