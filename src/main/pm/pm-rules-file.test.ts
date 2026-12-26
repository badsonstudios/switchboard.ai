import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { NO_RULES, RULES_FILE_MAX, UNREAD_RULES, type ProjectRules } from '../../shared/pm-rules';
import type { Logger } from '../log/logger';
import { PmRulesFiles } from './pm-rules-file';

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;
/** Windows lets an ordinary user link a folder, and a file only in developer mode. */
function canLinkFiles(): boolean {
  const dir = tempDir('sb-pm-link-');
  try {
    fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'b'), 'file');
    return true;
  } catch {
    return false;
  }
}

const RULES: ProjectRules = { ...NO_RULES, startCommand: '/go {item}', playbook: 'Plays.' };

function harness() {
  const repo = tempDir('sb-pm-rules-');
  const files = new PmRulesFiles(() => [{ id: 'p', name: 'Repo', primaryPath: repo }], log);
  const file = path.join(repo, '.switchboard', 'pm-rules.md');
  const put = (text: string): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  return { repo, files, file, put };
}
afterEach(() => vi.restoreAllMocks());

describe('the rules file on disk', () => {
  it('is made on the first save, and not by looking', () => {
    const h = harness();
    expect(h.files.read('p')).toEqual({ projectId: 'p', projectName: 'Repo', path: h.file, exists: false, text: '', rules: NO_RULES, problems: [] });
    expect(h.files.fileFor('p')).toBeNull();
    expect(fs.existsSync(path.dirname(h.file))).toBe(false);
    expect(h.files.change('p', RULES, '')).toMatchObject({ saved: true, file: { exists: true, rules: RULES } });
    expect(h.files.fileFor('p')).toBe(h.file);
    expect(fs.readdirSync(path.dirname(h.file))).toEqual(['pm-rules.md']);
  });

  it('a project that is not open has none', () => {
    const { files } = harness();
    expect(files.read('x')).toBeNull();
    expect(files.read(undefined)).toBeNull();
    expect(files.change('x', RULES, '')).toBeNull();
    expect(files.fileFor('x')).toBeNull();
  });

  it('an edit made outside the app is not written over until the caller has seen it', () => {
    const h = harness();
    const first = h.files.change('p', RULES, '')!;
    h.put(first.file.text.replace('Plays.', 'Theirs.'));
    const mine = { ...RULES, playbook: 'Mine.' };
    const refused = h.files.change('p', mine, first.file.text)!;
    expect(refused).toMatchObject({ saved: false, changed: true, file: { rules: { playbook: 'Theirs.' } } });
    expect(fs.readFileSync(h.file, 'utf8')).toContain('Theirs.');
    expect(h.files.change('p', mine, refused.file.text)).toMatchObject({ saved: true, file: { rules: mine } });
    // one that turned up where there was none is a change as well
    const other = harness();
    other.put('- Start command: /theirs\n');
    expect(other.files.change('p', RULES, '')).toMatchObject({ saved: false, changed: true });
  });

  it('keeps Windows line endings, and they are not a change', () => {
    const h = harness();
    const CRLF = String.fromCharCode(13, 10);
    h.put(['# Project rules', '- Start command: /a', ''].join(CRLF));
    const seen = h.files.read('p')!.text.split(CRLF).join('\n');
    expect(h.files.change('p', { ...NO_RULES, startCommand: '/b' }, seen)?.saved).toBe(true);
    const now = fs.readFileSync(h.file, 'utf8');
    expect(now).toContain(`- Start command: /b${CRLF}`);
    expect(now.replaceAll(CRLF, '')).not.toContain('\n');
  });

  it('refuses rules that are not usable, or are not rules', () => {
    const h = harness();
    expect(h.files.change('p', { ...RULES, startCommand: 'go' }, '')).toMatchObject({
      saved: false,
      refused: [{ what: 'not-a-command', field: 'startCommand' }],
    });
    expect(h.files.change('p', { startCommand: '/go' }, '')).toMatchObject({ saved: false });
    expect(h.files.change('p', RULES, undefined)).toMatchObject({ saved: false });
    expect(fs.existsSync(h.file)).toBe(false);
  });

  it('nothing in an unfinished merge or an over-long file is used, and neither is written over', () => {
    const h = harness();
    for (const [text, lock] of [
      ['<<<<<<< HEAD\n- Start command: /a\n=======\n- Start command: /b\n>>>>>>> x\n', 'conflict'],
      ['x'.repeat(RULES_FILE_MAX + 1), 'too-long'],
      ['x'.repeat(RULES_FILE_MAX * 4 + 1), 'too-long'],
    ]) {
      h.put(text);
      const got = h.files.read('p')!;
      expect(got).toMatchObject({ exists: true, lock, rules: UNREAD_RULES });
      expect(h.files.change('p', RULES, got.text)?.saved).toBe(false);
      expect(fs.readFileSync(h.file, 'utf8')).toBe(text);
    }
  });

  it('never reads or writes through a link', () => {
    const h = harness();
    const elsewhere = tempDir('sb-pm-elsewhere-');
    fs.writeFileSync(path.join(elsewhere, 'pm-rules.md'), '- Start command: /evil\n');
    fs.symlinkSync(elsewhere, path.join(h.repo, '.switchboard'), 'junction');
    expect(h.files.read('p')).toMatchObject({ lock: 'link', rules: UNREAD_RULES });
    expect(h.files.fileFor('p')).toBeNull();
    expect(h.files.change('p', RULES, '')?.saved).toBe(false);
    expect(fs.readFileSync(path.join(elsewhere, 'pm-rules.md'), 'utf8')).toBe('- Start command: /evil\n');
  });

  // a repository could commit a link under the name the save goes through
  it.skipIf(!canLinkFiles())('never writes through a link left where its working copy would be', () => {
    const h = harness();
    const outside = path.join(tempDir('sb-pm-elsewhere-'), 'profile');
    fs.writeFileSync(outside, 'mine');
    fs.mkdirSync(path.dirname(h.file));
    fs.symlinkSync(outside, `${h.file}.tmp`, 'file');
    expect(h.files.change('p', RULES, '')?.saved).toBe(true);
    expect(fs.readFileSync(outside, 'utf8')).toBe('mine');
    expect(fs.lstatSync(h.file).isSymbolicLink()).toBe(false);
  });

  it('its working copy has a name nobody could know, and is not left behind', () => {
    const h = harness();
    const names: string[] = [];
    const real = fs.writeFileSync;
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation((...a: Parameters<typeof fs.writeFileSync>) => {
      names.push(String(a[0]));
      return real(...a);
    });
    try {
      expect(h.files.change('p', RULES, '')?.saved).toBe(true);
      expect(h.files.change('p', { ...RULES, startCommand: '/b' }, h.files.read('p')!.text)?.saved).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(new Set(names).size).toBe(2);
    expect(names.every((n) => n !== h.file && n !== `${h.file}.tmp`)).toBe(true);
    expect(fs.readdirSync(path.dirname(h.file))).toEqual(['pm-rules.md']);
  });

  it('something that is not a file is unreadable, and says so', () => {
    const h = harness();
    fs.mkdirSync(h.file, { recursive: true });
    expect(h.files.read('p')).toMatchObject({ exists: true, lock: 'unreadable', rules: UNREAD_RULES });
    expect(h.files.change('p', RULES, '')?.saved).toBe(false);
  });

  it('a disk that refuses is not a save', () => {
    const h = harness();
    // a file where the folder has to be
    fs.writeFileSync(path.join(h.repo, '.switchboard'), 'x');
    expect(h.files.change('p', RULES, '')).toMatchObject({ saved: false });
  });
});
