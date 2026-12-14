// Role templates — the model (P2-E13-01, §5.15).
//
// Pure data and pure functions, so every case here is a table test. What is
// actually being pinned, in order of how much it would cost to get wrong:
//
//   1. The context policy maps to a context source in ONE place, totally.
//      #947 builds against that record; a second mapping is how `briefed` starts
//      meaning two things.
//   2. A built-in cannot be mutated — not by convention, but because there is no
//      storable value whose id resolves to one.
//   3. An unsupported policy is REFUSED with a reason, never silently degraded.
//      The whole point of #949's scope call.
import { describe, it, expect } from 'vitest';
import {
  BUILT_IN_ID_PREFIX,
  BUILT_IN_TEMPLATES,
  CONTEXT_POLICIES,
  CONTEXT_SOURCE,
  CONTEXT_SOURCES,
  DEFAULT_WORKSPACE_POLICY,
  REVIEW_MD_STATUS_LINES,
  ROLE_PROMPT_CHAR_CAP,
  RoleTemplate,
  TEMPLATE_ID_CHAR_CAP,
  TEMPLATE_NAME_CHAR_CAP,
  WORKSPACE_POLICIES,
  allTemplates,
  contextPolicyRefusalKey,
  copyOfBuiltIn,
  isBuiltInTemplateId,
  isContextPolicy,
  isReviewMdStatusLine,
  isSaneRoleTemplate,
  isWorkspacePolicy,
  templateById,
  templateRefusalKey,
  workspacePolicyRefusalKey,
} from './dispatch';
import { AUTONOMY_MODES } from './sessions';
import { ACCENTS } from './accents';
import en from './i18n/locales/en.json';

/**
 * The English behind a catalogue key, read out of `en.json` the way i18next
 * would — so a key that does not resolve reads as an empty string here rather
 * than as a test that quietly asserts nothing.
 */
function sentence(key: string): string {
  const found = key
    .split('.')
    .reduce<unknown>((node, k) => (node as Record<string, unknown>)?.[k], en);
  return typeof found === 'string' ? found : '';
}

/** A minimal valid user template. Each test mutates the one field it is about. */
function userTemplate(over: Partial<RoleTemplate> = {}): RoleTemplate {
  return {
    id: 'u1',
    name: 'My reviewer',
    rolePrompt: 'Review it.',
    autonomy: 'ask',
    contextPolicy: 'clean-room',
    workspacePolicy: 'same-folder',
    ...over,
  };
}

describe('the vocabularies', () => {
  it('offers exactly the three context amounts §5.15 names', () => {
    expect([...CONTEXT_POLICIES]).toEqual(['clean-room', 'briefed', 'full']);
  });

  it('offers exactly the three workspace policies §5.15 names', () => {
    // All three declared even though v1 carries out one — the alternative is
    // changing this type in Phase 3 and re-deciding what a stored template with
    // the missing value meant.
    expect([...WORKSPACE_POLICIES]).toEqual(['same-folder', 'fresh-worktree', 'fresh-clone']);
  });

  it('ships same-folder as the default', () => {
    expect(DEFAULT_WORKSPACE_POLICY).toBe('same-folder');
    expect(workspacePolicyRefusalKey(DEFAULT_WORKSPACE_POLICY)).toBeUndefined();
  });

  it('accepts its own values and nothing else', () => {
    for (const p of CONTEXT_POLICIES) expect(isContextPolicy(p)).toBe(true);
    for (const p of WORKSPACE_POLICIES) expect(isWorkspacePolicy(p)).toBe(true);
    for (const junk of ['', 'Clean-Room', 'cleanroom', 'worktree', 42, null, undefined, {}]) {
      expect(isContextPolicy(junk)).toBe(false);
      expect(isWorkspacePolicy(junk)).toBe(false);
    }
  });
});

describe('a context policy becomes a context source in exactly one place', () => {
  it('maps every policy, with nothing left over', () => {
    // ⚠️ THE DONE-WHEN'S SECOND BULLET. `Record<ContextPolicy, …>` makes the
    // table total at compile time; this pins the VALUES, so a policy quietly
    // repointed at another source fails here rather than in a dispatched
    // session that got the wrong amount of somebody's work.
    expect(CONTEXT_SOURCE).toEqual({
      'clean-room': 'artifact-bundle',
      briefed: 'context-package',
      full: 'fork-adoption',
    });
  });

  it('names a real source for each', () => {
    for (const p of CONTEXT_POLICIES) expect(CONTEXT_SOURCES).toContain(CONTEXT_SOURCE[p]);
  });

  it('gives each policy a source of its own', () => {
    // Three policies, three sources. If two policies ever shared one, the
    // distinction the user is choosing between would not exist in the plumbing.
    const sources = CONTEXT_POLICIES.map((p) => CONTEXT_SOURCE[p]);
    expect(new Set(sources).size).toBe(CONTEXT_POLICIES.length);
  });
});

describe('the three built-ins', () => {
  it('are Code Reviewer, Doc Writer and PR Author, in that order', () => {
    expect(BUILT_IN_TEMPLATES.map((t) => t.name)).toEqual([
      'Code Reviewer',
      'Doc Writer',
      'PR Author',
    ]);
  });

  it('carry §5.15’s context amounts: clean-room for review, briefed for writing', () => {
    const by = (name: string) => BUILT_IN_TEMPLATES.find((t) => t.name === name)!;
    expect(by('Code Reviewer').contextPolicy).toBe('clean-room');
    expect(by('Doc Writer').contextPolicy).toBe('briefed');
    expect(by('PR Author').contextPolicy).toBe('briefed');
  });

  it('are all dispatchable in v1 — no built-in is born refused', () => {
    // A built-in defaulting to `fresh-worktree` because §5.15 prefers it for
    // review would ship three templates the app cannot run.
    for (const t of BUILT_IN_TEMPLATES) expect(templateRefusalKey(t)).toBeUndefined();
  });

  it('use the app’s own autonomy vocabulary, at the quiet end', () => {
    for (const t of BUILT_IN_TEMPLATES) expect(AUTONOMY_MODES).toContain(t.autonomy);
    // The reviewer must not touch the tree, and `plan`'s write block is the
    // CLI's own — the one nothing in-app can Allow past (§5.16's plan-mode rule).
    expect(BUILT_IN_TEMPLATES.find((t) => t.name === 'Code Reviewer')!.autonomy).toBe('plan');
    // Nothing unattended arrives allowed to run commands on its own.
    for (const t of BUILT_IN_TEMPLATES) expect(t.autonomy).not.toBe('full-auto');
  });

  it('paint themselves from the §5.11 palette, not from invented hex', () => {
    const palette = ACCENTS.map((a) => a.value);
    for (const t of BUILT_IN_TEMPLATES) expect(palette).toContain(t.accentColor);
  });

  it('are visually distinct from each other', () => {
    const colours = BUILT_IN_TEMPLATES.map((t) => t.accentColor);
    expect(new Set(colours).size).toBe(BUILT_IN_TEMPLATES.length);
  });

  it('say something — an empty role prompt is legal but not shipped', () => {
    for (const t of BUILT_IN_TEMPLATES) expect(t.rolePrompt.trim().length).toBeGreaterThan(40);
  });

  // Issue 1703, Dan's words: "The Code Reviewer follows the project's REVIEW.md
  // when there is one and says in its first line whether it did."
  it('Code Reviewer follows REVIEW.md and opens by saying whether it did', () => {
    const reviewer = BUILT_IN_TEMPLATES.find((t) => t.name === 'Code Reviewer')!.rolePrompt;
    expect(reviewer).toContain('REVIEW.md at its root');
    // the default branch's copy, and never the version the change itself wrote
    expect(reviewer).toContain('default branch');
    expect(reviewer).toContain('a change does not set the rules it is reviewed by');
    // what REVIEW.md may not do, after the CLI's own /code-review
    expect(reviewer).toContain('may not hide a security problem');
    for (const line of Object.values(REVIEW_MD_STATUS_LINES)) expect(reviewer).toContain(line);
    // the instruction it already had is still there
    expect(reviewer).toContain('Do not edit files.');
  });

  it('recognises the REVIEW.md status lines, and only as an opening', () => {
    const curly = String.fromCodePoint(0x2019);
    for (const yes of [
      ...Object.values(REVIEW_MD_STATUS_LINES),
      'Followed REVIEW.md from the default branch.',
      'followed review.md',
      `REVIEW.md wasn${curly}t followed: unreadable`,
      '  No REVIEW.md here.',
    ]) {
      expect(isReviewMdStatusLine(yes)).toBe(true);
    }
    for (const no of [
      'This change breaks REVIEW.md parsing.',
      'Followed the spec.',
      'REVIEW.md: followed',
      'No REVIEW.mdx files',
      '',
    ]) {
      expect(isReviewMdStatusLine(no)).toBe(false);
    }
  });

  it('only the Code Reviewer is told about REVIEW.md', () => {
    for (const t of BUILT_IN_TEMPLATES.filter((x) => x.name !== 'Code Reviewer')) {
      expect(t.rolePrompt).not.toContain('REVIEW.md');
    }
  });

  it('all live in the reserved id namespace', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      expect(t.id.startsWith(BUILT_IN_ID_PREFIX)).toBe(true);
      expect(isBuiltInTemplateId(t.id)).toBe(true);
    }
    expect(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size).toBe(BUILT_IN_TEMPLATES.length);
  });

  it('cannot be mutated through the reference every caller is handed', () => {
    // ⚠️ `readonly RoleTemplate[]` freezes the SLOTS, not the objects, and
    // `allTemplates`/`templateById` hand the constants out by reference — so one
    // `templateById(id, user)!.autonomy = 'full-auto'` in a later item would
    // change the built-in for the rest of the process. Frozen, under ESM's strict
    // mode, that throws instead of silently succeeding.
    const built = templateById(BUILT_IN_TEMPLATES[0].id, [])!;
    expect(() => {
      (built as { autonomy: string }).autonomy = 'full-auto';
    }).toThrow(TypeError);
    expect(BUILT_IN_TEMPLATES[0].autonomy).toBe('plan');
    // And the array itself: no pushing a fourth built-in in at runtime.
    expect(() => (BUILT_IN_TEMPLATES as RoleTemplate[]).push(userTemplate())).toThrow(TypeError);
  });

  it('would themselves fail the USER-template predicate, and that is the point', () => {
    // Not a flaw in the predicate — the predicate guards the workspace file, and
    // a built-in has no business being in it. This is the assertion that makes
    // "they are code, not user data" mechanical.
    for (const t of BUILT_IN_TEMPLATES) expect(isSaneRoleTemplate(t)).toBe(false);
  });
});

describe('reading a template out of an untrusted file', () => {
  it('accepts a well-formed user template', () => {
    expect(isSaneRoleTemplate(userTemplate())).toBe(true);
  });

  it('accepts an empty role prompt — a half-written template is storable', () => {
    // The `isSaneRule` precedent: an editor needs to save work in progress.
    expect(isSaneRoleTemplate(userTemplate({ rolePrompt: '' }))).toBe(true);
  });

  it('refuses anything that is not a template-shaped object', () => {
    for (const junk of [null, undefined, 'x', 7, [], [userTemplate()]]) {
      expect(isSaneRoleTemplate(junk)).toBe(false);
    }
  });

  it('refuses a missing or empty id, and a nameless template', () => {
    expect(isSaneRoleTemplate(userTemplate({ id: '' }))).toBe(false);
    expect(isSaneRoleTemplate({ ...userTemplate(), id: undefined })).toBe(false);
    expect(isSaneRoleTemplate(userTemplate({ name: '   ' }))).toBe(false);
    expect(isSaneRoleTemplate({ ...userTemplate(), name: undefined })).toBe(false);
  });

  it('refuses a built-in id — the structural half of "the built-in is not mutated"', () => {
    // ⚠️ There is no storable value whose id resolves to a built-in, so
    // `templateById` can answer from code first and never be shadowed.
    for (const t of BUILT_IN_TEMPLATES) {
      expect(isSaneRoleTemplate({ ...userTemplate(), id: t.id })).toBe(false);
    }
    // The whole NAMESPACE, not just the three that exist — a build shipping a
    // fourth built-in must not find a user template squatting on its id.
    expect(isSaneRoleTemplate(userTemplate({ id: `${BUILT_IN_ID_PREFIX}whatever` }))).toBe(false);
  });

  it('refuses an autonomy this build does not know', () => {
    for (const m of AUTONOMY_MODES) {
      expect(isSaneRoleTemplate(userTemplate({ autonomy: m }))).toBe(true);
    }
    expect(isSaneRoleTemplate({ ...userTemplate(), autonomy: 'yolo' })).toBe(false);
    expect(isSaneRoleTemplate({ ...userTemplate(), autonomy: undefined })).toBe(false);
  });

  it('refuses a policy this build does not know', () => {
    expect(isSaneRoleTemplate({ ...userTemplate(), contextPolicy: 'some-day' })).toBe(false);
    expect(isSaneRoleTemplate({ ...userTemplate(), workspacePolicy: 'fresh-vm' })).toBe(false);
  });

  it('ACCEPTS a policy v1 cannot carry out — storable is not dispatchable', () => {
    // Deliberate: a `fresh-worktree` template loads and round-trips, and the
    // refusal happens at dispatch where there is somewhere to show the reason.
    const t = userTemplate({ workspacePolicy: 'fresh-worktree' });
    expect(isSaneRoleTemplate(t)).toBe(true);
    expect(templateRefusalKey(t)).toBeTruthy();
  });

  it('refuses a prompt, name or id past the sanity bound', () => {
    expect(isSaneRoleTemplate(userTemplate({ rolePrompt: 'x'.repeat(ROLE_PROMPT_CHAR_CAP) }))).toBe(
      true
    );
    expect(
      isSaneRoleTemplate(userTemplate({ rolePrompt: 'x'.repeat(ROLE_PROMPT_CHAR_CAP + 1) }))
    ).toBe(false);
    expect(isSaneRoleTemplate(userTemplate({ name: 'x'.repeat(TEMPLATE_NAME_CHAR_CAP + 1) }))).toBe(
      false
    );
    // The id is the one field no surface shows, so an uncapped one grows
    // workspace.json with nothing on screen to explain it.
    expect(isSaneRoleTemplate(userTemplate({ id: 'x'.repeat(TEMPLATE_ID_CHAR_CAP + 1) }))).toBe(
      false
    );
  });

  it('refuses an accent that is not a colour, but allows none at all', () => {
    // This value is PAINTED — it reaches the rail the way `identity.accentColor`
    // does — and in #948 it arrives over IPC from a template editor. The
    // vocabulary is checked here, not trusted there (§5.29).
    expect(isSaneRoleTemplate(userTemplate({ accentColor: undefined }))).toBe(true);
    for (const c of ACCENTS) expect(isSaneRoleTemplate(userTemplate({ accentColor: c.value }))).toBe(true);
    expect(isSaneRoleTemplate({ ...userTemplate(), accentColor: 0x123456 })).toBe(false);
    for (const junk of ['red', '#ff', '#ffff', 'var(--accent-teal)', '#12345g', '#123456; x']) {
      expect(isSaneRoleTemplate(userTemplate({ accentColor: junk }))).toBe(false);
    }
  });

  it('keeps a preferred AI that is a provider id, refuses one that is not (#1296)', () => {
    // Shape only: an AI not installed HERE is still a template worth keeping —
    // whether it can run is asked at dispatch time, and said in the dialog.
    for (const id of ['codex', 'claude-code', 'gemini-cli', 'my.local:qwen'])
      expect(isSaneRoleTemplate(userTemplate({ preferredProviderId: id })), id).toBe(true);
    for (const junk of ['', 'has space', 'x'.repeat(101), 42, null]) {
      expect(
        isSaneRoleTemplate({ ...userTemplate(), preferredProviderId: junk }),
        JSON.stringify(junk)
      ).toBe(false);
    }
  });

  it('the built-ins prefer no AI — they run on the author’s own', () => {
    for (const t of BUILT_IN_TEMPLATES) expect(t).not.toHaveProperty('preferredProviderId');
  });
});

describe('declared and refused, never silently degraded', () => {
  it('refuses both Phase 3 workspace policies, with a reason a user can act on', () => {
    // ⚠️ #949's scope call, and the sharpest reason in the epic: telling a
    // reviewer it has an isolated checkout while it runs tests in the author's
    // live tree is the surprise §5.7's isolation caveat exists to prevent.
    for (const p of ['fresh-worktree', 'fresh-clone'] as const) {
      const key = workspacePolicyRefusalKey(p);
      expect(key).toBeTruthy();
      const text = sentence(key!).toLowerCase();
      // Says what to do instead, not just that it cannot.
      expect(text).toContain('same folder');
      // …and that it is WAITING for something rather than never happening —
      // #949's done-when asks for the reason to name what it is waiting for,
      // which is the difference between a refusal and a dead end. Phase 3
      // deletes the table row above; the copy has to be deletable with it.
      expect(text).toContain('not available yet');
    }
    // The worktree one names the work it is waiting for by name, because it is
    // the policy §5.15 explicitly prefers for review — the user who selected it
    // had a reason, and "later" alone does not tell them whether to wait.
    expect(sentence(workspacePolicyRefusalKey('fresh-worktree')!).toLowerCase()).toContain(
      'git work'
    );
  });

  it('refuses the full context amount by default — forking is off', () => {
    const key = contextPolicyRefusalKey('full');
    expect(key).toBeTruthy();
    expect(sentence(key!).toLowerCase()).toContain('briefed');
    // OMITTED GATES MEAN OFF, which is what made #947's change safe: a caller
    // written before the gate existed gets the refusal it was written against,
    // and one that forgets the flag fails toward "not available".
    expect(contextPolicyRefusalKey('full', {})).toBe(key);
    expect(contextPolicyRefusalKey('full', { forkEnabled: false })).toBe(key);
  });

  it('lifts the full refusal when the experimental fork flag is on (#947)', () => {
    // ⚠️ A DELIBERATE REVERSAL of a line #946 wrote. #946 refused `full`
    // outright because v1 would not build it; #947's done-when says "reachable
    // only with the experimental flag on", #801 shipped the fork, and DESIGN
    // §5.15's own as-built note said one table entry is the line that changes.
    expect(contextPolicyRefusalKey('full', { forkEnabled: true })).toBeUndefined();
  });

  it('names the setting the user has to turn on, not just that it is off', () => {
    // A refusal that does not say what to do about it is a dead end. The other
    // two in this table each name an alternative; this one names a switch.
    const text = sentence(contextPolicyRefusalKey('full')!);
    expect(text).toContain('Settings');
    expect(text).toContain('Fork sessions');
  });

  it('forwards the gate through templateRefusalKey', () => {
    const t = { ...BUILT_IN_TEMPLATES[0], contextPolicy: 'full' as const };
    expect(templateRefusalKey(t)).toBe('dispatch.refusal.fullContext');
    expect(templateRefusalKey(t, { forkEnabled: true })).toBeUndefined();
    // ⚠️ AND `undefined` STILL DOES NOT MEAN "THIS WILL WORK". A fork is also
    // refused across providers and for a session with no conversation — facts
    // this module cannot see, settled by `main/sessions/dispatch-context.ts`.
    const worktree = { ...t, workspacePolicy: 'fresh-worktree' as const };
    expect(templateRefusalKey(worktree, { forkEnabled: true })).toBe(
      'dispatch.refusal.freshWorktree'
    );
  });

  it('names a catalogue key that resolves, not a hardcoded sentence', () => {
    // ⚠️ §5.21: no hardcoded user-visible strings, ever. i18next returns the KEY
    // when it cannot resolve one, so a typo here ships `dispatch.refusal.foo` to
    // the user — which is exactly the class #471 spent an issue removing.
    for (const key of [
      ...WORKSPACE_POLICIES.map(workspacePolicyRefusalKey),
      // ⚠️ AN ARROW, NOT A POINT-FREE `.map(contextPolicyRefusalKey)`. `map`
      // passes the INDEX as the second argument, which since #947 is the gates
      // parameter — and under `strictFunctionTypes` (every tsconfig here is
      // `strict`) that is a COMPILE ERROR, not a subtle runtime one: `number` is
      // not assignable to `DispatchGates | undefined`. Written out so the next
      // person does not "simplify" it and then wonder why `tsc` objects.
      ...CONTEXT_POLICIES.map((p) => contextPolicyRefusalKey(p)),
    ]) {
      if (key === undefined) continue;
      expect(key).toMatch(/^dispatch\.refusal\./);
      expect(sentence(key).length, `${key} is not in en.json`).toBeGreaterThan(20);
    }
  });

  it('⚠️ has a SENTENCE FOR EVERY MEMBER of both unions, not just the shipped ones', () => {
    // The refusal keys above are a PARTIAL table, so a missing entry is a
    // legitimate answer there. These two are not: `DispatchDialog` builds
    // `dispatch.policy.<p>` and `dispatch.workspace.<p>` from a union member and
    // renders the result, and i18next hands back the KEY when it cannot resolve
    // one. So a fourth member added to either union — which is exactly what
    // Phase 3 and Dispatch v2 will do — ships `dispatch.workspace.fresh-jail` to
    // the screen unless someone remembered the catalogue. This test is the
    // reminder, and it fails at the moment the union grows rather than in a
    // screenshot. Found in review: the new suite spot-checked two of five keys.
    for (const p of CONTEXT_POLICIES) {
      expect(sentence(`dispatch.policy.${p}`).length, p).toBeGreaterThan(0);
    }
    for (const p of WORKSPACE_POLICIES) {
      expect(sentence(`dispatch.workspace.${p}`).length, p).toBeGreaterThan(0);
    }
  });

  it('refuses nothing that v1 actually builds', () => {
    expect(contextPolicyRefusalKey('clean-room')).toBeUndefined();
    expect(contextPolicyRefusalKey('briefed')).toBeUndefined();
    expect(workspacePolicyRefusalKey('same-folder')).toBeUndefined();
  });

  it('reports the context refusal first when a template manages both', () => {
    // One sentence is what a menu row has space for; the second reason is one
    // click away once the first is fixed.
    const t = userTemplate({ contextPolicy: 'full', workspacePolicy: 'fresh-clone' });
    expect(templateRefusalKey(t)).toBe(contextPolicyRefusalKey('full'));
  });

  it('passes a template both policies allow', () => {
    expect(templateRefusalKey(userTemplate())).toBeUndefined();
  });
});

describe('the list on offer', () => {
  it('puts the built-ins first, then the user’s', () => {
    const mine = [userTemplate({ id: 'a' }), userTemplate({ id: 'b' })];
    expect(allTemplates(mine).map((t) => t.id)).toEqual([
      ...BUILT_IN_TEMPLATES.map((t) => t.id),
      'a',
      'b',
    ]);
  });

  it('is the built-in three on a fresh install', () => {
    expect(allTemplates([])).toHaveLength(BUILT_IN_TEMPLATES.length);
  });

  it('finds a template by id from either half', () => {
    const mine = [userTemplate({ id: 'a' })];
    expect(templateById('a', mine)?.id).toBe('a');
    expect(templateById(BUILT_IN_TEMPLATES[0].id, mine)?.name).toBe('Code Reviewer');
    expect(templateById('nope', mine)).toBeUndefined();
  });
});

describe('editing a built-in gives you a copy', () => {
  it('copies every field, under a new id and name', () => {
    const src = BUILT_IN_TEMPLATES[0];
    const copy = copyOfBuiltIn(src.id, { id: 'mine', name: 'My reviewer' })!;
    expect(copy).toEqual({ ...src, id: 'mine', name: 'My reviewer' });
    // And the copy is storable, which is the only reason to make one.
    expect(isSaneRoleTemplate(copy)).toBe(true);
  });

  it('leaves the built-in alone', () => {
    // ⚠️ THE DONE-WHEN'S FIRST BULLET. The built-in is a constant, so there is
    // nothing to mutate — but a copy that shared a reference would make that
    // untrue the first time somebody edited a field in place.
    const before = JSON.stringify(BUILT_IN_TEMPLATES[0]);
    const copy = copyOfBuiltIn(BUILT_IN_TEMPLATES[0].id, { id: 'mine', name: 'Mine' })!;
    copy.rolePrompt = 'something else';
    copy.autonomy = 'full-auto';
    expect(JSON.stringify(BUILT_IN_TEMPLATES[0])).toBe(before);
  });

  it('refuses an id that is not a built-in', () => {
    // So a caller cannot deep-copy a user template into a second user template
    // and call it a fork of a built-in.
    expect(copyOfBuiltIn('u1', { id: 'x', name: 'x' })).toBeUndefined();
    expect(copyOfBuiltIn(`${BUILT_IN_ID_PREFIX}nope`, { id: 'x', name: 'x' })).toBeUndefined();
  });
});
