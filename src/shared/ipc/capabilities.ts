// The IPC capability vocabulary (P2-E15-04, §5.23 + §5.29, AR-P0-2).
//
// Every channel between the renderer and main declares exactly one capability.
// First-party declares all of them, so this changes nothing at runtime today —
// THAT IS THE POINT. §5.23 says "the main process is the sole enforcer", which
// until now was true only because there was nothing to enforce: the preload
// exposed ~60 hand-maintained methods with no notion of who was allowed to
// call what. Phase 4 wires a plugin's manifest into the check that now exists,
// rather than inventing the check at the moment it first matters.
//
// Shared, not main-only, because the renderer's own bootstrap will eventually
// declare what it uses, and a plugin manifest names these strings.

/**
 * Capabilities, split read/write.
 *
 * The split is the one that will matter to a plugin: "show me the sessions" is
 * a very different ask from "start one", and a contribution that only needs to
 * observe should not have to request the power to act.
 */
export const CAPABILITIES = [
  'sessions.read', // list cards, statuses, pending permissions
  'sessions.spawn', // create / resume / close a session — starts processes
  'sessions.write', // rename, task label, autonomy, permission decisions
  // `pty.read` and `pty.write` went with the PTY transport (#952). They granted
  // attach-to-output-stream and send-keystrokes respectively, and there is no
  // terminal to do either to. A future adapter that hosts a byte-oriented CLI
  // would reintroduce them here, with the channels they guard.
  'transcripts.read',
  'git.read',
  'git.write', // STAGE, UNSTAGE, DISCARD, COMMIT, and the branch/sync verbs
  // (E24 Git v2 layer 2, §5.7). Its own capability for the sharpest
  // reason in this whole vocabulary: everything under `git.read`
  // reveals what is already on disk, while this CHANGES THE USER'S
  // REPOSITORY — and one of its verbs, discard, is the only
  // operation in switchboard that can destroy work no other copy
  // of exists. A consumer that lists changed files must never
  // acquire the power to throw them away by holding one grant, and
  // a future read-only contribution must be able to hold
  // `git.read` and nothing else.
  'events.read',
  'events.write', // acknowledge / dismiss
  'settings.read',
  'settings.write',
  'workspace.read',
  'workspace.write',
  'groups.read',
  'groups.write',
  'mcp.read', // enumerate the MCP servers a session can see, and ask the CLI
  // whether it is connected to them (§5.17, #632). Its OWN
  // capability rather than `environment.probe`, by the same
  // argument that split `fs.probe` from `fs.read`: this reveals
  // WHICH tools a session is wired to — server names, endpoints,
  // and the NAMES of the credentials they carry — which is a
  // meaningfully different power from "read the CLI's version".
  // A Phase-4 consumer can hold one without the other.
  'mcp.write', // ADD OR REMOVE an MCP server, reset a project's approvals, and
  // type `/mcp` into a live session (§5.17, #714). Split from
  // `mcp.read` for the reason the whole vocabulary is split, and
  // this is the sharpest instance of it: reading tells you which
  // tools a session has, while writing DEFINES A PROGRAM THE CLI
  // WILL LAUNCH — and at `project` scope that definition lands in
  // a file which is checked in, so it runs on a teammate's machine
  // when they next clone. Nearer `update.install` than
  // `settings.write`, and never implied by holding `mcp.read`.
  'app.window', // display geometry, popout movement
  'environment.probe', // runs the CLI to read its version, stats the user's
  // home config. Named for what it DOES, not where the
  // answer is shown — "settings.read" hid a child process.
  'fs.probe', // existence/type of an arbitrary caller-supplied path
  'fs.list', // the NAMES of the entries in a directory, or of the files under
  // one (`fs:listFiles`, issue 2093), scoped to open
  // session folders by the same `ReadScope` as `fs.read` (#521
  // layer 2, §5.35). Sits between the two words above it because
  // that is where its cost sits: more than `fs.probe`, which
  // answers one guessed path at a time and cannot ENUMERATE, and
  // strictly less than `fs.read`, which hands over the bytes of
  // every file the listing names. Its own word rather than folded
  // into `fs.read` for the reason this whole vocabulary is split:
  // a Phase-4 contribution that wants to draw a file tree must
  // not thereby acquire the power to read every file in it. NOT
  // the `fs:watch` case — that one reuses `fs.read` because what
  // it reveals is a subset of the bytes it already grants, and a
  // list of names is not.
  'fs.read', // the CONTENTS of a file, scoped to open session folders plus
  // what the user picked (P2-E16-01, §5.30). Deliberately NOT
  // folded into `fs.probe`: existence-and-type is strictly less
  // power than bytes, and the whole point of splitting the
  // vocabulary is that a Phase-4 consumer can hold one without
  // the other. Same argument as `update.check` vs
  // `update.install` below.
  'fs.write', // REPLACES THE CONTENTS OF A FILE the user is editing (E43 step 5,
  // §5.37). Never implied by `fs.read`: reading shows what is on
  // disk, this changes it. Narrower than that scope as well: an open
  // session's folder only, not what the user picked, not the bundled
  // manual, not an instruction file the CLI reported.
  'fs.manage', // MAKES, RENAMES AND THROWS AWAY files and folders (E43 step 8,
  // §5.37). Not `fs.write`: that one changes what is in a file that is there,
  // and refuses if it is not the copy that was read. The same reach: an open
  // session's folder, and never that folder itself.
  'html.preview', // RUNS A PAGE from an open session's folder, scripts and all, in
  // a hidden boxed window (issue 2090, §5.37). Not `fs.read`: that hands
  // over bytes, and this executes them. The box has no network.
  'html.remote', // lets ONE such page load things from the web until it is closed
  // or changes. Its own word, because it is the only thing that can carry
  // anything out of the box, and a user's click is what grants it.
  'dialog.open', // a NATIVE file dialog. Deliberately its own capability:
  // holding "sessions" must not imply the power to put an
  // OS dialog in front of the user.
  'update.check', // contacts the RELEASE HOST over the network and reads a
  // locally-resolved credential to do it (P2-E19-03). Named
  // for what it does, per `environment.probe`: this is the
  // only capability in the app that makes an outbound
  // request to the internet, and hiding that under
  // "settings.read" would be exactly the mislabelling that
  // precedent exists to prevent.
  'update.install', // DOWNLOADS AN EXECUTABLE AND RUNS IT (P2-E19-04). The
  // sharpest capability in the app, and deliberately not
  // folded into `update.check`: reading a version number and
  // replacing the binary on disk are not the same power, and
  // a contribution that wants the first must not silently
  // acquire the second.
  'provider.status', // reads the PROVIDER'S PUBLIC STATUS PAGE over the
  // network (P2-E14-07, §5.14). Its own capability for
  // the `update.check` reason: it is an outbound request
  // to a third-party host, and that fact must be legible
  // in the manifest rather than hidden under
  // "settings.read". Read-only and unauthenticated — it
  // sends nothing, which is what keeps §5.14 inside the
  // local-first constraint.
  'push.read', // which phone-push / webhook switches are on, and WHICH
  // credentials exist (booleans — never a value; there is no
  // channel that reads one back, see `events/push-ipc.ts`).
  'push.write', // the switches, and writing a credential INTO the OS store
  // (P2-E14-06, §5.29). Not folded into `settings.write`: the
  // `fs.read` argument applies — depositing a secret in the
  // credential store is strictly more power than flipping a
  // preference, and a Phase-4 contribution that wants the
  // second must not silently acquire the first.
  'push.send', // SENDS SESSION-DERIVED TEXT TO A THIRD-PARTY HOST the user
  // configured — the setup dialog's "Send test" (P2-E14-06).
  // Its own capability for the `update.check` / `provider.status`
  // reason, and it is the sharpest of the three: those two READ
  // from a public host, this one WRITES a session's task label
  // out of the machine.
  'diagnostics.report', // builds a zip of the logs AND POSTS A NEW ISSUE to the
  // project's GitHub repo (#815). Its own capability for the
  // `push.send` reason, and it is the same shape: this WRITES
  // machine-derived text out to a third-party host. The fact
  // that `update.check` already talks to the same host is not
  // a reason to share its word — that one reads a version
  // number, this one creates something.
  'diagnostics.perf', // appends timings to the LOCAL performance capture file
  // (#923). Its own word, and it is the weakest of this
  // family on purpose: it writes durations and interaction
  // names to one file on this machine and can reach nothing
  // else. Deliberately NOT folded into `diagnostics.report`,
  // because that one SENDS — and the whole point of E21 is
  // that measurement is instrumentation, not telemetry. A
  // future consumer allowed to time the UI must not thereby
  // acquire the ability to post what it timed.
  'diagnostics.credential', // stores the GitHub token that makes the above
  // possible (#815). Split from `diagnostics.report` by
  // exactly the argument `push.write` makes: depositing a
  // secret in the OS credential store is strictly more
  // power than filing a report, and a Phase-4 consumer
  // that may file one must not silently acquire the
  // ability to plant the credential it is filed with.
  'shell.openExternal', // hands a URL to the user's BROWSER. Its own capability
  // for the `dialog.open` reason — putting something in
  // front of the user, outside the app, is a power in its
  // own right and is not implied by anything else.
  'shell.openPath', // hands a LOCAL PATH to the OS — "Open externally" and
  // "Reveal in folder" (P2-E16-02, §5.30). Deliberately NOT
  // folded into `shell.openExternal`, and the difference is
  // not pedantry: a URL goes to the browser, which sandboxes
  // it, while a path goes to whatever the OS has registered
  // for that extension — and for `.exe`, `.bat` or `.lnk`
  // that is EXECUTION. Sharper power, separate word. The
  // handlers behind it re-check `fs.read`'s scope, so it can
  // only ever be aimed at a file the caller could already
  // have read.
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/**
 * Channel -> capability. Registration reads the channel name FROM this map, so
 * a typo is a compile error rather than a feature that silently stops working
 * — channels are strings, and nothing else would catch it.
 */
export const CHANNEL_CAPABILITIES = {
  // --- inbound: renderer calls main -------------------------------------
  // the renderer is listening for claimed chords (#90); until it says so, the
  // browser process claims none of them
  'app:acceleratorReady': 'app.window',
  // The four Cut/Copy/Paste/Select All labels for the right-click menu (#526),
  // already translated. `app.window` because that is what it is: chrome for a
  // window this caller already owns. It reads nothing and starts nothing — the
  // menu it names is built from Electron ROLES, so a caller cannot smuggle an
  // action in through a label.
  'app:contextMenuLabels': 'app.window',
  // A renderer dialog closed; main re-seats keyboard focus (#909). It can
  // only blur+focus a window of ours that ALREADY has focus, so it moves
  // nothing and raises nothing.
  'app:refocusAfterDialog': 'app.window',
  'app:movePopout': 'app.window',
  // Did the popped-out window that closed last go because the app was asked to
  // exit (issue 2316)? One yes or no about a window that is gone.
  'app:popoutClosedByExit': 'app.window',
  'app:raisePopout': 'app.window',
  // The mirror of the line above (P2-E13-03) — `app.window` for the same reason,
  // because it is the same power pointed the other way: bring one of this app's own
  // windows to the front on an explicit request.
  'app:raiseMain': 'app.window',
  // A session that needs you brings ITS window forward (#756). The same power
  // again, on the renderer's resolved focus-stealing policy rather than a
  // click; main gates it (master switch, quiet hours, reachability).
  'app:attentionRaise': 'app.window',
  'app:setAttentionBadge': 'app.window',
  // keep-awake (#1670): the indicator's state (it names sessions, so
  // `sessions.read`), and a battery level the window read for main, which has
  // none of its own (`app.window`, the same kind of report as the badge above)
  'power:keepAwake': 'sessions.read',
  'power:battery': 'app.window',
  'editor:get': 'sessions.read',
  'editor:set': 'shell.openPath',
  'editor:openFolder': 'shell.openPath',
  'editor:openFile': 'shell.openPath',
  'editor:pickCustom': 'shell.openPath',
  'app:workAreas': 'app.window',
  // The Help ▸ Report a problem dialog (#815). `reportStatus` answers BOOLEANS
  // only — whether a credential can be resolved at all — and never a value;
  // there is no channel here that reads one back, for `push-ipc.ts`' reason.
  // CREDENTIAL, not report: every field it answers is a credential fact —
  // whether one can be resolved, whether the store works, whether one is saved.
  // `push.read` sets the precedent two tables away in `docs/extensibility.md`
  // ("WHICH credentials exist — booleans, never a value"). Tagged as `report` it
  // would let a consumer granted only the send power learn credential state for
  // free, while one granted only the credential power could not ask whether the
  // store it writes to even works.
  // E21's capture (#923). `record` appends to the local file; `mainStats` reads
  // main's own event-loop delay so the summary can tell a blocked MAIN process
  // apart from a slow renderer — a distinction the renderer cannot make alone.
  'perf:record': 'diagnostics.perf',
  'perf:mainStats': 'diagnostics.perf',
  'perf:hasCapture': 'diagnostics.perf',
  'perf:reveal': 'shell.openPath',
  // Settings → Advanced → Testing (#1331): which screen this project's own e2e
  // windows open on, kept in `~/.switchboard-e2e.env`. Reading it (and the
  // display list it is labelled against) is `settings.read`; choosing a screen
  // writes that one file and is `settings.write`. The renderer names a SCREEN,
  // never a path or a value — main decides what the line says.
  'testDisplay:get': 'settings.read',
  'testDisplay:set': 'settings.write',
  // …and the same file's other key (#1335): open the test windows without
  // taking focus. A boolean in, one line out; the same grant as the screen.
  'testDisplay:setNoActivate': 'settings.write',
  'diag:reportStatus': 'diagnostics.credential',
  'diag:submit': 'diagnostics.report',
  'diag:cancel': 'diagnostics.report',
  'diag:setGitHubToken': 'diagnostics.credential',
  // Help ▸ Feature request… (#1008). `shell.openExternal` and deliberately NOT
  // `diagnostics.report`, even though one of its two channels names the same
  // repo. That word means "POSTS A NEW ISSUE" — it is the power to create
  // something on a third-party host without the user seeing it happen. This
  // channel cannot create anything: it opens a pre-filled form, in the user's
  // own mail client or browser, and every one of them waits on a Send button
  // this app does not own. What it really exercises is the power the
  // `shell.openExternal` entry names exactly — "putting something in front of
  // the user, outside the app". Tagging it `diagnostics.report` would hand a
  // future consumer that only needs to open a form the ability to file issues
  // silently, which is the split `diagnostics.credential` was made for.
  'feedback:featureRequest': 'shell.openExternal',
  // ── DISPATCH (P2-E13-03, §5.15) ────────────────────────────────────────
  //
  // NO NEW CAPABILITY, and that is a decision rather than an oversight. Neither
  // channel exercises a power this vocabulary cannot already name:
  //
  //  * `dispatch:options` reads the role templates, which are rows in
  //    `workspace.json` — the same file `workspace:getUi` reads — plus the author
  //    session's opening prompt. `workspace.read` is the honest grant for a
  //    workspace-file read, and minting `dispatch.read` for one list would add a
  //    capability whose whole meaning is "the same as workspace.read".
  //  * `dispatch:prepare` builds a briefing out of another session's transcript
  //    and diff, which is `sessions.read` — exactly what `sessions:contextOffer`
  //    holds for doing the same work through the context chip.
  //
  // NOTE WHAT NEITHER OF THEM IS: `sessions.spawn`. Nothing here starts a
  // session — `sessions:create` does, and it already holds that grant. A surface
  // with these two and not that one can compose a dispatch and cannot run it.
  'dispatch:options': 'workspace.read',
  'dispatch:prepare': 'sessions.read',
  // The round-trip's one button (P2-E13-05): hand a finished dispatch's report
  // to the author's composer. `sessions.write` because that is what it does —
  // the same grant `sessions:siblingMessageAck` holds for the other end of the
  // identical delivery, and a power meaningfully beyond the two reads above.
  // NOT `events.write`: the event is where the button lives, not what it moves.
  'dispatch:inject': 'sessions.write',
  'events:ack': 'events.write',
  'events:seen': 'events.write',
  'events:dismiss': 'events.write',
  'events:list': 'events.read',
  // read a file's contents — scope-checked, size-capped and refused in MAIN
  // (P2-E16-01). Its own family, because it belongs to no session.
  'fs:read': 'fs.read',
  // a PDF's bytes, for the page view (issue 2088): the same scope as `fs:read`,
  // and only for a file that is a PDF by name and by content
  'fs:readPdf': 'fs.read',
  // one level of one directory, for the Explorer (#521 layer 2, §5.35).
  // `fs.list` and NOT `fs.read`: it answers names, never bytes, and the two are
  // separately grantable on purpose.
  'fs:listDir': 'fs.list',
  // every file under a session folder, for quick-open (issue 2093). The same
  // word: it is what walking `fs:listDir` folder by folder already gives, in
  // one bounded answer, and still names and never bytes.
  'fs:listFiles': 'fs.list',
  // the Search view (issue 2094): lines out of the files of open sessions, and
  // stop looking. `fs.read`, because it is a part of the bytes that already gives.
  'fs:search': 'fs.read',
  'fs:searchCancel': 'fs.read',
  // saving a file edited in the app (E43 step 5, §5.37)
  'fs:write': 'fs.write',
  // the Explorer's New, Rename and Delete (E43 step 8)
  'fs:create': 'fs.manage',
  'fs:rename': 'fs.manage',
  'fs:trash': 'fs.manage',
  // a file's bytes, to attach to a prompt: `fs:read`'s scope, any kind of file
  'fs:readAttachment': 'fs.read',
  // which files have unsaved text, and what is left after "save everything":
  // the two halves of the question the app asks when it closes
  'fs:unsaved': 'fs.write',
  'fs:saveAllDone': 'fs.write',
  // the document viewer's `Open file…` (P2-E16-02). It is the ONE path that
  // widens `fs.read`'s scope, and it widens it by asking the user — which is
  // why it is tagged `dialog.open` and not `fs.read`: the power being exercised
  // is "put an OS dialog in front of the user", and the grant is its result.
  'fs:pickFile': 'dialog.open',
  // Help ▸ User manual: where the bundled manual's first page is. `fs.read`,
  // because what it does is put the app's OWN manual folder in that scope —
  // the caller names no path, so it cannot be aimed anywhere else.
  'fs:manual': 'fs.read',
  // a link inside a rendered document, handed to the browser (P2-E16-02)
  'fs:openExternal': 'shell.openExternal',
  // a link to ANOTHER APP in a reply (#1658): `vscode://`, `obsidian://`. Main
  // re-checks the hard-deny list and the user's allow list on every call
  'links:openApp': 'shell.openExternal',
  // …and the kinds the user said "Always" to, listed and removable in Settings
  'links:appKinds': 'settings.read',
  'links:forgetAppKind': 'settings.write',
  // the §5.30 escape hatch: the file itself, in the user's own tools
  'fs:openPath': 'shell.openPath',
  // a picture or a page a reply offered (#1235): the same hand-off, type-checked in main
  'fs:openViewable': 'shell.openPath',
  // a path a reply named (#1611): a folder or an ordinary file opens, and a
  // runnable one is only ever SHOWN in its folder. Scope- and type-checked in main
  'fs:openFromReply': 'shell.openPath',
  // is a path a reply named a file, a folder, or nothing (#1611)? Existence and
  // type and nothing else, which is `fs.probe`'s word, and narrower than it:
  // answered only inside the read scope
  'fs:statForLinks': 'fs.probe',
  // a picture from the conversation, by the handle main minted for it (#1240):
  // main writes its own copy and hands THAT to the system's viewer
  'feed:openPicture': 'shell.openPath',
  // a file a session sent (issue 2358), by the handle main minted for it: what
  // it is now, and the press that lets the viewer read that one file
  'feed:sentFile': 'transcripts.read',
  'feed:openSentFile': 'shell.openPath',
  // the CLI's summary behind a compaction divider, by the handle main minted
  // for it (#1374): conversation text, read-only
  'feed:compactionSummary': 'transcripts.read',
  'fs:reveal': 'shell.openPath',
  // Follow the file a viewer has open, so it re-renders when an agent rewrites
  // it (P2-E16-04). `fs.read` and not a capability of its own: it is answered by
  // the same `ReadScope`, and what it reveals — that a file you may already read
  // has changed — is strictly less than the bytes `fs:read` hands over. The
  // notice carries no content, so this cannot become a second way to read.
  'fs:watch': 'fs.read',
  // which sessions have read a file (E43 step 6c): names of sessions, for a file in scope
  'fs:knownBy': 'fs.read',
  'fs:unwatch': 'fs.read',
  // the HTML preview (issue 2090): open and close one, its size, the reader's
  // mouse and keys, "I have drawn that picture", a reload, and Ctrl+C
  'htmlPreview:open': 'html.preview',
  'htmlPreview:close': 'html.preview',
  'htmlPreview:resize': 'html.preview',
  'htmlPreview:input': 'html.preview',
  'htmlPreview:drawn': 'html.preview',
  'htmlPreview:reload': 'html.preview',
  'htmlPreview:copy': 'html.preview',
  'htmlPreview:remote': 'html.remote',
  'git:fileVersions': 'git.read',
  // The commit history (E24 Git v2 item 1, §5.7). `git.read` and not a word of
  // its own: it reveals strictly less than `git:fileVersions` already hands over
  // — commit metadata and line COUNTS, where that channel gives the bytes of a
  // file at HEAD — and the whole point of the split is that a consumer should not
  // have to request more power than it uses. A reader of the log is a reader of
  // the repository, which is what `git.read` means.
  'git:log': 'git.read',
  // What one commit changed, and one file at two revisions (E24 Git v2 item 4).
  // `git.read` for the same reason `git:log` is: both reveal strictly less than
  // `git:fileVersions` already hands over.
  'git:commitFiles': 'git.read',
  'git:fileVersionsAt': 'git.read',
  // ⚠️ **THE WRITE HALF (E24 Git v2 item 12), AND THE SPLIT IS THE WHOLE POINT.**
  // Every channel above reveals what is already on disk; these three CHANGE the
  // user's repository, and `git:discard` can destroy work no other copy of
  // exists. A consumer that lists changed files must not acquire the power to
  // throw them away by holding one grant.
  //
  // All three on ONE capability rather than three: they are the same power
  // (switchboard may alter this repository) and a surface that can stage can
  // trivially reach the same end state as one that can unstage. Discard is the
  // one that is genuinely different in kind, and what protects it is a CONFIRM
  // in the renderer and a refusal on anything ambiguous in main — not a fourth
  // capability nobody would grant separately.
  'git:stage': 'git.write',
  'git:unstage': 'git.write',
  'git:discard': 'git.write',
  // The commit itself (E24 Git v2 item 13). Same capability as the three above:
  // it is the same power, and a surface that can stage can already decide what a
  // commit will contain. What makes it different in KIND is `--amend`, which
  // rewrites history — and what protects that is its place behind a ⋯ rather
  // than a fifth grant nobody would hold separately.
  'git:commit': 'git.write',
  // Partial staging (E24 Git v2 item 14). `git:hunks` READS a diff and could
  // have been `git.read` on the letter of it — it is `git.write` because it
  // exists only to be handed back to `git:applyPatch`, and a capability split
  // that let a consumer hold half of one operation would be a split that
  // describes our file layout rather than a power.
  'git:hunks': 'git.write',
  'git:applyPatch': 'git.write',
  // Branch and sync (E24 Git v2 item 15). `git:fetch` arguably only READS — it
  // updates remote-tracking refs and touches no file — but it is `git.write`
  // because it is the one capability in this app that makes an OUTBOUND NETWORK
  // REQUEST on the user's credentials, and that fact has to be legible in a
  // manifest rather than hidden under a word that means "read the working tree".
  // The same argument `update.check` and `provider.status` are named for.
  'git:fetch': 'git.write',
  'git:pull': 'git.write',
  'git:push': 'git.write',
  'git:checkout': 'git.write',
  'git:createBranch': 'git.write',
  // the provider's service health as main currently understands it (P2-E14-07)
  'health:get': 'provider.status',
  // the polling switch is an ordinary preference, like the update auto-check
  'health:getPrefs': 'settings.read',
  'health:setPrefs': 'settings.write',
  'git:status': 'git.read',
  // which changed files `.gitattributes` marks generated (issue 1827): the
  // attribute names only, strictly less than `git:fileVersions` hands over
  'git:generatedPaths': 'git.read',
  // what changed inside one submodule (issue 1615): a status read of a
  // repository inside the folder `git:status` already reads, read-only
  'git:submodule': 'git.read',
  'groups:orderFrom': 'groups.read',
  'groups:palette': 'groups.read',
  // Projects (E42, #1637). The list and the record edits organise the rail,
  // the same power a group has; `inspect` and `worktrees` RUN GIT in the
  // repo, so they are `git.read` like `git:status`.
  'projects:list': 'groups.read',
  'projects:open': 'groups.write',
  'projects:update': 'groups.write',
  'projects:remove': 'groups.write',
  'projects:orderPms': 'groups.write',
  'projects:move': 'groups.write',
  'projects:inspect': 'git.read',
  'projects:worktrees': 'git.read',
  // Step 2 (#1506). Making a worktree runs the project's setup command, and
  // the settings store that command, so both are `sessions.spawn` (they start
  // processes). Discarding a failed build deletes a worktree and maybe its
  // brand-new branch: `git.write`. The busy-folder read and the branch list
  // run git: `git.read`. The job list and dismissing one organise the rail.
  'projects:createWorktree': 'sessions.spawn',
  'projects:configure': 'sessions.spawn',
  'projects:claimJob': 'sessions.spawn',
  'projects:discardJob': 'git.write',
  'projects:branches': 'git.read',
  'projects:checkout': 'git.read',
  'projects:jobs': 'groups.read',
  'projects:dismissJob': 'groups.write',
  'projects:defaults': 'settings.read',
  'projects:setDefaults': 'settings.write',
  // the same power as `editor:openFolder`: start the user's chosen editor
  'projects:openInEditor': 'shell.openPath',
  // Step 3 (#1638), finishing a worktree. The numbers on the card and what the
  // PR dialog starts from only read (`gh pr list` included): `git.read`.
  // Update, abort, push & open a PR, local merge and removal change the repo
  // (or the remote, like `git:push`): `git.write`.
  'projects:worktreeStats': 'git.read',
  // issue 1667: the card's PR label, one read-only `gh pr list` per repo
  'projects:worktreePrs': 'git.read',
  'projects:prContext': 'git.read',
  'projects:updateWorktree': 'git.write',
  'projects:abortUpdate': 'git.write',
  'projects:openPr': 'git.write',
  'projects:mergeLocal': 'git.write',
  'projects:removeCheck': 'git.read',
  'projects:removeWorktree': 'git.write',
  // Clean up finished worktrees (#1666): the removal check, for every
  // worktree of the project at once. It only reads.
  'projects:cleanupList': 'git.read',
  // The MCP Manager's read half (§5.17, #632). Two channels and one capability:
  // both answer "what MCP servers does this folder's session have", one off the
  // config files and one off the CLI. They are split because they have wildly
  // different COSTS — the listing is two file reads, the health check connects
  // to every server and can take seconds — not because they are different
  // powers.
  'mcp:list': 'mcp.read',
  'mcp:status': 'mcp.read',
  'mcp:health': 'mcp.read',
  // The write half (#714, extended #729 and #734). All EIGHT hold `mcp.write`,
  // INCLUDING `mcp:reconnect` — which does not touch the config at all, but does
  // put keystrokes into a live session, and grouping it with the reads would
  // have let a listing-only consumer type into a terminal. What it may type is
  // not open-ended: main sends the literal `/mcp` and a carriage return, never
  // caller-supplied text.
  //
  // `mcp:toggle` IS THE MOST DANGEROUS OF THE FILE-AND-SESSION ONES and reads
  // like the least. It writes `disabledMcpServers` in `~/.claude.json` —
  // measured, it PERSISTS past the session — and the CLI treats an absent
  // `enabled` as "disable" while answering success. A read capability would have
  // been an easy mistake: it looks like a view control and it silently turns off
  // a user's tooling.
  //
  // ⚠️ `mcp:authenticate` AND `mcp:clearAuth` ACT ON AN ACCOUNT, NOT ON A
  // CONFIG FILE (#734) — one starts an OAuth flow, which on a real connector
  // may put a browser in front of the user, and the other discards credentials
  // the CLI is holding. **`mcp.write` DOES NOT EXPRESS THAT, and saying so is
  // the honest version of this comment.** Anything granted `mcp.write` in order
  // to add a server also gets to start a sign-in and to throw one away; these
  // are the first account-acting channels in the app and the capability
  // vocabulary predates them. A separate `mcp.auth` is the fix if a consumer
  // ever needs one without the other — worth doing before this file gains a
  // third such verb, not because anything today is mis-scoped.
  'mcp:add': 'mcp.write',
  'mcp:remove': 'mcp.write',
  'mcp:resetApprovals': 'mcp.write',
  'mcp:toggle': 'mcp.write',
  'mcp:reconnectServer': 'mcp.write',
  'mcp:authenticate': 'mcp.write',
  'mcp:clearAuth': 'mcp.write',
  'notifications:getPrefs': 'settings.read',
  // Whether the quiet window is open right now, and how many events it has held
  // (P2-E14-05b). Reads settings plus a count of the app's own held list —
  // nothing a `notifications:getPrefs` plus a clock would not already tell you.
  'notifications:quietState': 'settings.read',
  // The missed-events digest (P2-E14-05c). The list #482's `heldCount` counts,
  // and the review that empties it. `settings.read`/`settings.write` by the same
  // reading `rules:*` takes below: a held notification is a notification
  // preference's consequence, and clearing one changes no more than the toast
  // toggle beside it does. Reading it tells a caller nothing
  // `notifications:quietState` did not already admit to holding.
  'notifications:listSuppressed': 'settings.read',
  'notifications:clearSuppressed': 'settings.write',
  'notifications:setPrefs': 'settings.write',
  // Which card is in front of the user (#1267) — the window reporting its own
  // state, so the needs-you cue does not ring for the session being looked at.
  // `app.window` rather than `settings.write`: it changes no stored setting
  // and grants nothing, and the worst a lying caller can do is make one cue
  // ring or not ring.
  'notifications:setFrontCard': 'app.window',
  'preflight:check': 'environment.probe',
  // ── THE AIs (E40 item 08, #1291; `main/ai-catalog/ipc.ts`) ─────────────
  // No new capability: each channel exercises a power already named. Reading
  // is `settings.read`; choosing the default and removing an entry is
  // `settings.write`; "Look again" RUNS each AI's version / sign-in check,
  // which is `environment.probe` by that word's own definition. Adding a
  // "Something else", testing one, and running an AI's sign-in each DEFINE
  // OR START A PROGRAM — `sessions.spawn`, never `settings.write`, for the
  // `mcp.write` reason. "Check for new AIs" is one unauthenticated GET of a
  // public JSON file that sends nothing — `provider.status` describes it
  // exactly, and it runs only on a user press.
  'ais:list': 'settings.read',
  'ais:default': 'settings.read',
  'ais:lastRegistryCheck': 'settings.read',
  'ais:setDefault': 'settings.write',
  'ais:customRemove': 'settings.write',
  'ais:lookAgain': 'environment.probe',
  'ais:startOffers': 'environment.probe',
  'ais:customAdd': 'sessions.spawn',
  'ais:customTest': 'sessions.spawn',
  'ais:login': 'sessions.spawn',
  'ais:checkRegistry': 'provider.status',
  // Phone push + webhook (P2-E14-06, §5.9 + §5.29). Three capabilities for four
  // channels because the powers really are three: read the shape of the config,
  // write it (credential store included), and make something leave the machine.
  'push:getConfig': 'push.read',
  'push:setPrefs': 'push.write',
  'push:setSecret': 'push.write',
  'push:test': 'push.send',
  // Notification RULES (P2-E14-03). They are notification preferences that
  // happen to be per-session, so they carry the settings capabilities rather
  // than minting a pair of their own — reading one tells you nothing a
  // `notifications:getPrefs` did not, and writing one changes no more than the
  // toast toggle beside it does.
  'rules:list': 'settings.read',
  'rules:notifyWhenDone': 'settings.read',
  'rules:setNotifyWhenDone': 'settings.write',
  // Per-session sounds (P2-E14-05a) — the same reasoning as the rules above:
  // which cue a card rings is a notification preference that happens to be
  // per-session. The two PUSH channels below carry no capability of their own
  // either; they are main talking, and `send` is not a power the renderer has.
  'sounds:get': 'settings.read',
  'sounds:set': 'settings.write',
  // "I took that cue and could not play it" — the renderer's answer to
  // `audio:play`, and the thing that lets main fall back to a beep instead of
  // leaving an attention event silent. It reads nothing and changes nothing;
  // `settings.read` is the narrowest tag that fits.
  'audio:failed': 'settings.read',
  // The five `pty:*` channels went with the transport (#952).
  'sessions:allowAllSession': 'sessions.write',
  // The ladder's middle rung and the revoke surface (#974). `allowFile` widens
  // what the session may do without asking, so it is a write; `revoke` NARROWS
  // it and is a write for the same reason `setModel` is — it changes what the
  // running session will do next. `standingGrants` only reports.
  'sessions:allowFileForSession': 'sessions.write',
  'sessions:allowHeldFile': 'sessions.write',
  'sessions:revokeStandingGrant': 'sessions.write',
  'sessions:standingGrants': 'sessions.read',
  'sessions:cards': 'sessions.read',
  'sessions:closeCard': 'sessions.spawn',
  'sessions:create': 'sessions.spawn',
  // the window's answer to a close main asked it for (#1844); it only reports what the window did
  'sessions:closeStartedDone': 'sessions.write',
  // the window can start cards now: the ones main wants opened again after a
  // relaunch (issue 2148), and what became of each. The start itself is `sessions:create`
  'sessions:wakeReady': 'sessions.read',
  'sessions:wakeCardDone': 'sessions.write',
  // the user opens a finished worker session that sleeps, with or without a message (issue 2377)
  'sessions:wakeAsleep': 'sessions.write',
  // Pure app-side state (#1282): the name `sessions:create` WOULD give a new
  // session, read from the saved records. Reserves nothing, starts nothing.
  'sessions:suggestTitle': 'sessions.read',
  'sessions:decidePermission': 'sessions.write',
  'sessions:submitPrompt': 'sessions.write',
  'sessions:interrupt': 'sessions.write',
  'sessions:scheduleContinueAtReset': 'sessions.write',
  'sessions:cancelContinueAtReset': 'sessions.write',
  // The control channel (#721). `listModels` READS — it asks the CLI what it
  // would accept and changes nothing — while `setModel` changes what the
  // session is running mid-flight, which is a write by any reading.
  //
  // WORTH NOTING WHAT IS NEW HERE: every other `sessions.read` channel (`cards`,
  // `list`, `pendingPermissions`, `slashCommands`) reads app-side state, and
  // this is the first that writes bytes into a live child's stdin to get its
  // answer. It is still a read of the SESSION — nothing about it changes — and
  // `mcp:health` set the precedent by running the CLI under `mcp.read`. But a
  // future reviewer weighing a third one should weigh that, not just the verb.
  'sessions:listModels': 'sessions.read',
  // Pure app-side state: what the last `system:init` reported (#721).
  'sessions:currentModel': 'sessions.read',
  // Pure app-side state too: the mode the session last announced (#1072).
  'sessions:currentMode': 'sessions.read',
  // Pure app-side state: which credential the session last said it bills (issue 1920)
  'sessions:currentApiKeySource': 'sessions.read',
  // Pure app-side state: whether fast mode serves the session, as it last said (issue 1793)
  'sessions:currentFastMode': 'sessions.read',
  'sessions:currentPlanLimit': 'sessions.read',
  'sessions:currentContinueAtReset': 'sessions.read',
  // Pure app-side state: what each session has running in the background (#1752)
  'sessions:backgroundTasks': 'sessions.read',
  'sessions:workersAll': 'sessions.read',
  // Pure app-side state: which worktrees each card's session made (issue 1884)
  'sessions:worktreeClaimsAll': 'sessions.read',
  // Pure app-side state: which cards another session started (#1800)
  'sessions:startedAll': 'sessions.read',
  // Pure app-side state: the AI's suggested next prompt for a session (#1635)
  'sessions:currentPromptSuggestion': 'sessions.read',
  // the window says the user typed, took or dismissed it (#1635). Changes no
  // session, only what main keeps for one, as the waiting note's × does.
  'sessions:dismissPromptSuggestion': 'sessions.write',
  // Remote Control (#1782). Turning it on makes the session drivable from
  // outside this computer, so the switch is `sessions.write` and is only ever
  // the window's (or main's own, by the setting below, #1847); the pull and
  // the push only say what is on.
  'sessions:setRemoteControl': 'sessions.write',
  'sessions:dismissRemoteControlError': 'sessions.write',
  'sessions:remoteControlAll': 'sessions.read',
  // What the app's own side calls have spent so far (#1880): the pull a
  // reloaded window makes, beside the `sessions:usage` pushes. A read of a
  // figure main already shows; it spends nothing.
  'sessions:sideCallUsage': 'sessions.read',
  // Every live session's usage as it stands (#1897): the same pull, for the
  // sessions' own figures. A read of what main already pushed; spends nothing.
  'sessions:usageAll': 'sessions.read',
  // Pure app-side state: which controls the session's AI declared, and its
  // name (E40 item 04, #1287). Nothing is asked of the session itself.
  'sessions:controls': 'sessions.read',
  'sessions:setModel': 'sessions.write',
  // Effort (#1115): the same split as the model. Reading asks the live CLI
  // two questions and changes nothing; setting changes how the session
  // thinks from the next turn on.
  'sessions:effort': 'sessions.read',
  'sessions:setEffort': 'sessions.write',
  // How full the context window is (#715): one question, changes nothing.
  'sessions:contextUsage': 'sessions.read',
  'sessions:dropLive': 'sessions.spawn',
  // Move a card to a past conversation picked from ITS OWN history (#1090).
  // `sessions.spawn` like `dropLive`: it ends the card's live session and
  // decides what the next one resumes, which is the power that tag names.
  'sessions:switchConversation': 'sessions.spawn',
  // E40 item 11 (#1294): move a card to another AI — it ends the card's session
  // and starts another, so it is the same capability as the pick above
  'sessions:switchAi': 'sessions.spawn',
  // a card whose folder was renamed or moved (issue 2190). Looking reads other
  // cards and the picked folder's repository; moving decides where sessions start
  'sessions:movedFolderLook': 'sessions.spawn',
  'sessions:movedFolderMove': 'sessions.spawn',
  // a drive that did not answer: does it by now? Only that, and nothing of the folder
  'sessions:driveAnswers': 'fs.probe',
  'sessions:isDirectory': 'fs.probe',
  // What the app repaired about a card's conversation history this run (#539) —
  // adopted or ceded. `sessions.read`: it says which card is in which
  // conversation, which `sessions:cards` already tells this caller.
  'sessions:historyRepairs': 'sessions.read',
  // "I have read that" — the only way a history notice leaves. `sessions.write`
  // and not `.read`: it edits persisted workspace state.
  'sessions:dismissHistoryRepair': 'sessions.write',
  // a folder's own Codex settings that were left out of a session: what the cards
  // say, and the user's answer. The answer decides what a session starts with, so
  // it is the capability that starts one.
  'sessions:folderSettings': 'sessions.read',
  'sessions:decideFolderSettings': 'sessions.spawn',
  'sessions:folderDecisions': 'sessions.read',
  'sessions:forgetFolderDecision': 'sessions.spawn',
  'sessions:knownCards': 'sessions.read',
  'sessions:list': 'sessions.read',
  'sessions:pendingPermissions': 'sessions.read',
  'sessions:pickFolder': 'dialog.open',
  'sessions:rename': 'sessions.write',
  'sessions:renameCard': 'sessions.write',
  'sessions:setAutonomy': 'sessions.write',
  // `send_to_session`'s window half (P2-E11-05, §5.4). The READ of a card's
  // auto-accept flag is `sessions.read` like every other card preference.
  //
  // The WRITE is `sessions.write` — the same word as `setAutonomy` above, and
  // that is the comparison to make: full-auto lets an agent run tools nobody
  // approved, this lets a SIBLING'S message start a turn nobody approved. Both
  // take the human out of one loop, deliberately, on one card. Not a word of
  // its own for the reason `setAutonomy` has none; if the vocabulary ever
  // splits "remove a human gate" from "rename a card", both move together.
  'sessions:acceptFromSiblings': 'sessions.read',
  'sessions:setAcceptFromSiblings': 'sessions.write',
  // "I am holding that message" — and `sessions.write`, not `.read`, although
  // it changes nothing in main. Its answer is relayed to ANOTHER AGENT as a
  // statement of fact ("it is waiting in that session's message box"), so a
  // consumer allowed only to observe must not be able to forge one.
  'sessions:siblingMessageAck': 'sessions.write',
  'sessions:setTaskLabel': 'sessions.write',
  // A card's sticky note (#1544): the user's own label on the card, never sent
  // to the AI. Read/write like the task label beside it.
  'sessions:note': 'sessions.read',
  'sessions:setNote': 'sessions.write',
  // "Let Claude write it" (#1544): SENDS THE SESSION A PROMPT, so `sessions.write`,
  // the same word as `sessions:submitPrompt`
  'sessions:askForNote': 'sessions.write',
  // the automatic waiting note (#1544 part 4): read it, and × it
  'sessions:waitingNote': 'sessions.read',
  'sessions:dismissWaitingNote': 'sessions.write',
  'sessions:slashCommands': 'sessions.read',
  // why some skills are missing from that popup (#1328): file names only
  'sessions:slashHints': 'sessions.read',
  // The composer's `@` popup list (P2-E11-07): `summariesFrom`, the same source
  // the bus's `list_sessions` answers from, so the two cannot disagree.
  'sessions:summaries': 'sessions.read',
  // The composer's `@Name` at send (P2-E11-08). TRANSCRIPTS, not sessions: the
  // answer carries another session's recent output, which `transcripts:search`
  // already gates — a surface allowed only to LIST sessions must not be able to
  // read what they said.
  'sessions:resolveMentions': 'transcripts.read',
  // The same send WITH a self-written handoff (#1126). A SEPARATE CHANNEL, and
  // a WRITE one, because that is what it is: it submits a prompt into every
  // session the draft names and spends a turn of each. Folding it into the
  // channel above as a flag would have let a surface that may only READ
  // transcripts start work in other sessions.
  'sessions:resolveMentionsWithHandoff': 'sessions.write',
  'sessions:cancelHandoff': 'sessions.write',
  // The context chip's drop dialog (P2-E11-10, §5.5). TRANSCRIPTS for exactly
  // `resolveMentions`' reason, and more so: the answer carries a rendered
  // handoff built from another session's conversation — its goal, its plan, the
  // files it touched, what it last said. A caller allowed only to LIST sessions
  // must not be able to read what they did.
  'sessions:contextOffer': 'transcripts.read',
  // E40 item 12 (#1295): the briefing an AI was handed on a switch — a summary
  // of a conversation, so the same tag as the handoff above
  'sessions:briefingText': 'transcripts.read',
  'settings:getAutoLabels': 'settings.read',
  'settings:setAutoLabels': 'settings.write',
  // AI-written task labels (#758). An ordinary preference pair: the switch
  // decides whether a contained one-shot may run, and nothing on this channel
  // can start, reach or read a session.
  'settings:getAiLabels': 'settings.read',
  'settings:setAiLabels': 'settings.write',
  // waiting notes on/off (#1544 part 4)
  'settings:getWaitingNotes': 'settings.read',
  'settings:setWaitingNotes': 'settings.write',
  'settings:getIdleNotes': 'settings.read',
  'settings:setIdleNotes': 'settings.write',
  // keep the computer awake while a session works (#1670)
  'settings:getKeepAwake': 'settings.read',
  'settings:setKeepAwake': 'settings.write',
  // "a session keeps hitting the same failure" threshold and switch (#1668)
  'settings:getRepeatedFailure': 'settings.read',
  'settings:setRepeatedFailure': 'settings.write',
  // "Suggest my next prompt" on/off (#1635)
  'settings:getPromptSuggestions': 'settings.read',
  'settings:getRemoteControlAuto': 'settings.read',
  // The PMs (issue 2143). The board is a session's, and a first message starts
  // one, so they are `sessions.*`; how PMs behave,
  // the two Markdown files included, is `settings.*`.
  'pm:all': 'sessions.read',
  'pm:firstMessage': 'sessions.write',
  // a session's conversation in short, as `sessions:contextOffer` is
  'pm:handOver': 'transcripts.read',
  'pm:setAtOnce': 'sessions.write',
  'pm:control': 'sessions.write',
  'pm:controlProject': 'sessions.write',
  'pm:add': 'sessions.write',
  'pm:make': 'sessions.write',
  'pm:unmake': 'sessions.write',
  'pm:remove': 'sessions.write',
  'pm:getSettings': 'settings.read',
  'pm:setSettings': 'settings.write',
  'pm:resetSettings': 'settings.write',
  'pm:getTexts': 'settings.read',
  'pm:setText': 'settings.write',
  'pm:resetText': 'settings.write',
  // starts the user's editor on one of our own two files, named by key
  'pm:openText': 'shell.openPath',
  'pm:getRules': 'fs.read',
  'pm:setRules': 'fs.write',
  'pm:openRules': 'shell.openPath',
  'settings:setPromptSuggestions': 'settings.write',
  // #1847: THE ONE `settings.write` CHANNEL THAT CHANGES WHO CAN REACH A
  // SESSION: on, every Claude session is made drivable from outside this
  // computer as it starts. If `settings.write` is ever granted more narrowly
  // or to anything but the first-party window, this one does not go with it.
  'settings:setRemoteControlAuto': 'settings.write',
  // Extra command-line options for Claude sessions (issue 1651). The write
  // puts typed text on a future session's command line, so main checks it
  // against the deny-list here and again before the argv; it can never name
  // an option Switchboard relies on, nor a character cmd.exe acts on.
  'settings:getClaudeExtraArgs': 'settings.read',
  'settings:setClaudeExtraArgs': 'settings.write',
  // How much task label is shown (#877) — a rendering preference; nothing on
  // this channel can start, reach or read a session.
  'settings:getTaskLabelSize': 'settings.read',
  'settings:setTaskLabelSize': 'settings.write',
  // §5.5 Level 3, behind its experimental flag (P2-E11-12). An ordinary
  // preference read/write pair — the flag only decides whether a SURFACE is
  // drawn; nothing here can start, fork or reach a session.
  'settings:getExperimentalFork': 'settings.read',
  'settings:setExperimentalFork': 'settings.write',
  // Detailed performance capture (#923). An ordinary preference pair: it
  // decides whether the renderer loads its tier-2 instrumentation and whether
  // main opens a capture file. Nothing on this channel reads a session, and the
  // capture itself carries durations and interaction names only.
  'settings:getPerfCapture': 'settings.read',
  'settings:setPerfCapture': 'settings.write',
  'transcripts:binding': 'transcripts.read',
  'update:cancelInstall': 'update.install',
  'update:check': 'update.check',
  'update:getPrefs': 'settings.read',
  // The one-shot "you're now on vX" the previous run left behind. A READ of a
  // preference, not an install — it can no more start one than `getPrefs` can.
  'update:handshake': 'settings.read',
  'update:install': 'update.install',
  'update:openExternal': 'shell.openExternal',
  // "Skip this version" and the auto-check toggle are ordinary preferences —
  // they persist in the workspace store next to the notification prefs, and
  // deserve no capability of their own.
  'update:setPrefs': 'settings.write',
  'transcripts:blocks': 'transcripts.read',
  // The last prompt of one session, for the hover (#631): a few hundred
  // characters out of the blocks the line above already serves whole.
  'transcripts:lastPrompt': 'transcripts.read',
  // Session history (P2-E20-01, §5.33): a folder's past conversations, each with
  // a short description. TRANSCRIPTS, not sessions, by `sessions:resolveMentions`'
  // argument above — the description is the conversation's own `ai-title` or, when
  // it has none, the user's FIRST PROMPT VERBATIM. That is conversation content,
  // and it is content from conversations no card has ever owned, so a surface
  // allowed only to list sessions must not be able to read it.
  'transcripts:history': 'transcripts.read',
  // Pin a conversation in History (issue 1657). A WORKSPACE write, not a
  // transcripts one: it writes an id and a time into the app's own workspace
  // file and never touches a transcript. It reads no conversation content, so
  // `transcripts.read` would be the wrong power to ask for.
  'transcripts:pin': 'workspace.write',
  // Session find (P2-E17-01, §5.31). Deliberately NOT a capability of its own,
  // unlike E16's `fs.read`, and the reason is the FILE rather than the payload:
  // this scans the transcript the watcher already picked for that session, so it
  // reads nothing a holder of `transcripts.read` was not already being streamed
  // block by block from — same file, same watcher, same trust boundary. (It does
  // return MORE of that file than `transcripts:blocks` does: past `DETAIL_CAP`,
  // and from blocks the view buffer dropped. That is a different depth of the
  // same conversation, not a different power.)
  'transcripts:search': 'transcripts.read',
  'workspace:getLayout': 'workspace.read',
  'workspace:getUi': 'workspace.read',
  'workspace:getWorkspaces': 'workspace.read',
  'workspace:isReadOnly': 'workspace.read',
  'workspace:whyReadOnly': 'workspace.read',
  // what the one upgrade changed (issue 2260): counts, and where the backup is
  'workspace:upgradeSummary': 'workspace.read',
  'workspace:upgradeRead': 'workspace.write',
  // whether the workspace file can still be written (#207). A READ of the
  // store's own health — it starts nothing and changes nothing.
  'workspace:saveState': 'workspace.read',
  'workspace:setLayout': 'workspace.write',
  'workspace:setUi': 'workspace.write',
  'workspace:setWorkspaces': 'workspace.write',

  // --- outbound: main pushes to a window --------------------------------
  // Tagged and routed through the broker too. A no-op today, but without it a
  // Phase-4 plugin would receive every session event regardless of what it
  // declared — and that is not a thing to discover once there is a plugin to
  // break.
  // an allowlisted chord was claimed above the renderer (#90) — the browser
  // process took the key and names the command it stands for
  'app:accelerator': 'app.window',
  'app:displaysChanged': 'app.window',
  'app:popoutGeometryChanged': 'app.window',
  // "make this noise" / "say this" (P2-E14-05a). Main has no audio device; the
  // renderer is where Chromium's is. `settings.read` because the payload is a
  // cue NAME and a sentence the user has already been shown on every other
  // channel — it grants no reach the notification prefs did not.
  'audio:play': 'settings.read',
  'audio:speak': 'settings.read',
  'events:changed': 'events.read',
  // quiet hours just held another one (P2-E14-05c). The same fact
  // `notifications:listSuppressed` answers, for the digest that is already on
  // screen when the next event is held — so a drawer open at 03:00 does not
  // have to poll to stay true.
  'notifications:suppressed': 'settings.read',
  // a watched file moved, or went away (P2-E16-04). Same capability as asking
  // for the watch, and as the read the viewer answers it with.
  'fs:changed': 'fs.read',
  // the Search view's hits as they are found (issue 2094)
  'fs:searchResults': 'fs.read',
  // the preview's pictures and state (issue 2090)
  'htmlPreview:event': 'html.preview',
  // the app is closing and the user said Save (E43 step 5): save every file
  // with unsaved text, then answer `fs:saveAllDone`
  'fs:saveAll': 'fs.write',
  // a poll the renderer did not ask for finished, or the local corroboration
  // rule raised/cleared (P2-E14-07). Same capability as reading it.
  'health:status': 'provider.status',
  // the AIs list, the default or a detection answer changed (#1291) — the
  // same facts `ais:list` / `ais:default` read
  'ais:changed': 'settings.read',
  // keep-awake turned on or off, or its sessions changed (#1670); the same
  // fact `power:keepAwake` reads
  'power:keepAwakeChanged': 'sessions.read',
  // a screen was plugged in, unplugged or rearranged (#1331) — the same facts
  // `testDisplay:get` reads, so the Testing picker never lists a dead screen
  'testDisplay:changed': 'settings.read',
  // a card gained or lost its live session — re-read `sessions:cards` (#170)
  'sessions:cardsChanged': 'sessions.read',
  'sessions:exited': 'sessions.read',
  // the same fact as `sessions:historyRepairs`, for the ones that happen after a
  // window has already asked
  'sessions:historyRepair': 'sessions.read',
  // the same list as `sessions:folderSettings`, whenever it changes
  'sessions:folderSettingsChanged': 'sessions.read',
  'sessions:feedBlock': 'transcripts.read',
  'sessions:feedReset': 'transcripts.read',
  'sessions:permissionRequest': 'sessions.read',
  // the push half of `sessions:standingGrants` (#974). Its OWN name, like
  // `permissionRequest` beside `pendingPermissions`: one map, one key, and a
  // push that shared a handle's name would be one typo from being routed as
  // the wrong kind of channel.
  'sessions:standingGrantsChanged': 'sessions.read',
  'sessions:permissionResolved': 'sessions.read',
  // "bring this card to the front" — pushed when the user clicked an OS toast
  // for a held permission (P2-E14-04). `sessions.read` and not `.write`: it
  // moves the SCREEN, not a session. The verdict, if there is one, still goes
  // through `sessions:decidePermission` and its `sessions.write`.
  'sessions:revealCard': 'sessions.read',
  // A sibling's message to hold in a card's composer (P2-E11-05). The main→
  // renderer inject channel §5.4 calls for. `sessions.read`: the window is
  // being TOLD something about a session, and the payload has no field that
  // can make it act — `shared/sibling-message.ts` is built so that it cannot.
  'sessions:siblingMessage': 'sessions.read',
  'sessions:status': 'sessions.read',
  // who stopped a session's turn (issue 1706) — the card's pill says it
  'sessions:stopped': 'sessions.read',
  // a card's task label moved, and the renderer did not do it (P2-E7-06) —
  // carries the new value, because its two readers have nothing to re-read
  'sessions:taskLabel': 'sessions.read',
  // a card's note moved (#1544) — carries the new value, like the task label
  'sessions:noteChanged': 'sessions.read',
  'sessions:waitingNoteChanged': 'sessions.read',
  'sessions:usage': 'sessions.read',
  // which model a session is running, the moment it moves (#746) — the footer's
  // source, and the same capability as the pull it complements
  // (`sessions:currentModel`)
  'sessions:model': 'sessions.read',
  'sessions:effortSet': 'sessions.read',
  // which MODE a session says it is in, the moment the CLI changes it (#1072)
  'sessions:mode': 'sessions.read',
  // the mode STORED on a card, after each change of it (issue 2345)
  'sessions:cardMode': 'sessions.read',
  // which credential a session says it bills, the moment it changes (issue 1920)
  'sessions:apiKeySource': 'sessions.read',
  // whether fast mode serves a session, the moment that changes (issue 1793)
  'sessions:fastMode': 'sessions.read',
  'sessions:planLimit': 'sessions.read',
  'sessions:continueAtReset': 'sessions.read',
  // a card's background-task list moved (#1752) — carries the new list
  'sessions:background': 'sessions.read',
  'sessions:workers': 'sessions.read',
  // a card's session made a worktree, or the card closed (issue 1884)
  'sessions:worktreeClaims': 'sessions.read',
  // a card's "started by" link was made or changed (#1800)
  'sessions:startedByChanged': 'sessions.read',
  // PM sessions (issue 2143): one card's role or job record moved, and the settings
  'pm:changed': 'sessions.read',
  'pm:settingsChanged': 'settings.read',
  // main asks the window to add a card for a session another session started (#1800)
  'sessions:startCard': 'sessions.read',
  // ...and to open a card's session again without showing it (issue 2148)
  'sessions:wakeCard': 'sessions.read',
  // main asks the window to close a card for the session that started it (#1844)
  'sessions:closeStarted': 'sessions.read',
  // a session's suggested next prompt appeared or went (#1635)
  'sessions:promptSuggestion': 'sessions.read',
  // a card's Remote Control changed (#1782) — on, connecting, off, or failed
  'sessions:remoteControl': 'sessions.read',
  // how far the download/verify/install has got (E19-04). Same capability as
  // starting one: a window that may not install may not watch one either.
  'update:installStatus': 'update.install',
  // a worktree build moved a step (#1506) — same capability as the job list
  'projects:jobChanged': 'groups.read',
  // a check the renderer did not ask for (the daily timer, or the menu item)
  // finished — the renderer decides whether that becomes a dialog
  'update:status': 'update.check',
  // saving started failing, or started working again (#207). Same capability
  // as reading the state: a window that may ask may be told.
  'workspace:saveStateChanged': 'workspace.read',
} as const satisfies Record<string, Capability>;

/**
 * DYNAMIC channel families — one channel per session, so they cannot be listed.
 *
 * ⚠️ EMPTY SINCE #952, AND KEPT ON PURPOSE. The only member was
 * `pty:data:<sessionId>`, the terminal's output stream, with one channel per
 * attached pane — and the REASON it was here is the part worth keeping: a map of
 * fixed names would have missed it entirely, which is the kind of gap that makes
 * a security check worth less than it looks.
 *
 * The next per-session channel family will have the same shape and the same
 * trap. Deleting this would mean rediscovering it.
 */
export const CHANNEL_PREFIX_CAPABILITIES = {} as const satisfies Record<string, Capability>;

export type StaticChannel = keyof typeof CHANNEL_CAPABILITIES;
/**
 * No dynamic families today — see `CHANNEL_PREFIX_CAPABILITIES` (#952).
 *
 * `never` rather than a deleted type: `Channel` below is the app-wide vocabulary
 * and a family added later belongs in this union, not in a new one. It is not a
 * member of `Channel` while it is `never`, which is why that union names only
 * the static half.
 */
export type DynamicChannel = never;
export type Channel = StaticChannel;

// Maps, not object lookups. `CHANNEL_CAPABILITIES['constructor']` returns the
// Object constructor — truthy, not a Capability, and it would sail straight
// past the "untagged channel" branch in the broker. Reachable only through an
// untyped caller today, but a security primitive should not depend on every
// future caller being well-typed.
const EXACT = new Map<string, Capability>(Object.entries(CHANNEL_CAPABILITIES));
const PREFIXES: ReadonlyArray<[string, Capability]> = Object.entries(CHANNEL_PREFIX_CAPABILITIES);

// Resolved dynamic channels, memoised. `pty:data:<id>` misses the exact map by
// construction and is the highest-volume channel in the app — one terminal
// chunk is one lookup, so the prefix scan would run per chunk forever. The key
// space is bounded by live sessions.
const RESOLVED = new Map<string, Capability | undefined>();

/** The capability a channel requires, or undefined if it is not a known channel. */
export function capabilityFor(channel: string): Capability | undefined {
  const exact = EXACT.get(channel);
  if (exact) return exact;
  if (RESOLVED.has(channel)) return RESOLVED.get(channel);
  let found: Capability | undefined;
  for (const [prefix, cap] of PREFIXES) {
    if (channel.startsWith(prefix)) {
      found = cap;
      break;
    }
  }
  RESOLVED.set(channel, found);
  return found;
}

/** Everything — what first-party is granted, and nothing less. */
export function allCapabilities(): Set<Capability> {
  return new Set(CAPABILITIES);
}
