import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { PM_TEXT_MAX } from '../../shared/pm';
import type { Logger } from '../log/logger';
import { BUILT_IN_PLAYBOOK } from './built-in-texts';
import { PmTexts } from './pm-texts';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const V1 = { playbook: '# One\n', workerBrief: '# Brief one\n' };
const V2 = { playbook: '# Two\n', workerBrief: '# Brief two\n' };
const make = (dir: string, shipped = V1): PmTexts => new PmTexts(dir, log, shipped);

describe('the playbook and the worker brief as files', () => {
  it('both are written the first time, as Markdown the user can find', () => {
    const dir = path.join(tempDir('sb-pm-'), 'pm-sessions');
    new PmTexts(dir, log).ensure();
    expect(fs.readdirSync(dir).sort()).toEqual(['playbook.md', 'shipped.json', 'worker-brief.md']);
    expect(fs.readFileSync(path.join(dir, 'playbook.md'), 'utf8')).toBe(BUILT_IN_PLAYBOOK);
  });

  it('an edit made outside the app is what the next job reads', () => {
    const t = make(tempDir('sb-pm-'));
    expect(t.read('playbook')).toMatchObject({ text: '# One\n', builtIn: true });
    fs.writeFileSync(t.pathOf('playbook'), '# Mine\n');
    expect(t.read('playbook')).toMatchObject({ text: '# Mine\n', builtIn: false });
    expect(t.read('workerBrief').builtIn).toBe(true);
  });

  it('a newer app brings an untouched file up to date and leaves an edited one alone', () => {
    const dir = tempDir('sb-pm-');
    make(dir).ensure();
    fs.writeFileSync(make(dir).pathOf('workerBrief'), '# Mine\n');
    const next = make(dir, V2);
    expect(next.read('playbook')).toMatchObject({ text: '# Two\n', builtIn: true });
    expect(fs.readFileSync(next.pathOf('playbook'), 'utf8')).toBe('# Two\n');
    expect(next.read('workerBrief')).toMatchObject({ text: '# Mine\n', builtIn: false });
  });

  it('an editor that only changed the line endings has not edited it', () => {
    const dir = tempDir('sb-pm-');
    make(dir).ensure();
    fs.writeFileSync(make(dir).pathOf('playbook'), `${String.fromCharCode(0xfeff)}# One\r\n\r\n`);
    expect(make(dir).read('playbook').builtIn).toBe(true);
    expect(make(dir, V2).read('playbook').text).toBe('# Two\n');
  });

  it('saved from the app, and put back', () => {
    const t = make(tempDir('sb-pm-'));
    expect(t.write('playbook', '# Mine')).toBe(true);
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe('# Mine');
    expect(t.reset('playbook')).toBe(true);
    expect(t.read('playbook')).toMatchObject({ text: '# One\n', builtIn: true });
  });

  it('refuses what is not text or is too long, and keeps what was there', () => {
    const t = make(tempDir('sb-pm-'));
    t.write('playbook', '# Mine');
    expect(t.write('playbook', 7)).toBe(false);
    expect(t.write('playbook', 'x'.repeat(PM_TEXT_MAX + 1))).toBe(false);
    expect(t.read('playbook').text).toBe('# Mine');
  });

  it('a blank file, or one that cannot be read, is the shipped text; the file is not written over', () => {
    const dir = tempDir('sb-pm-');
    const t = make(dir);
    t.ensure();
    fs.writeFileSync(t.pathOf('playbook'), '  \n');
    expect(t.read('playbook').text).toBe('# One\n');
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe('  \n');
    fs.rmSync(t.pathOf('workerBrief'));
    fs.mkdirSync(t.pathOf('workerBrief')); // reads as an error that is not "missing"
    expect(t.read('workerBrief')).toMatchObject({ text: '# Brief one\n', builtIn: true });
  });

  it('a change is not written over an edit the person had not seen, and that edit is handed back', () => {
    const t = make(tempDir('sb-pm-'));
    t.ensure();
    fs.writeFileSync(t.pathOf('playbook'), '# Theirs');
    expect(t.change('playbook', { text: '# Mine' }, '# One')).toMatchObject({ saved: false, changed: true, text: { text: '# Theirs' } });
    expect(t.change('playbook', 'shipped', '# One')).toMatchObject({ saved: false, changed: true });
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe('# Theirs');
    // seen now, so it is theirs to replace
    expect(t.change('playbook', { text: '# Mine' }, '# Theirs')).toMatchObject({ saved: true, text: { text: '# Mine' } });
    expect(t.change('playbook', 'shipped', '# Mine')).toMatchObject({ saved: true, text: { builtIn: true } });
  });

  it('a file only part of which is shown is never written from that part, only reset', () => {
    const t = make(tempDir('sb-pm-'));
    const long = 'x'.repeat(PM_TEXT_MAX + 5);
    fs.writeFileSync(t.pathOf('playbook'), long);
    const cut = t.read('playbook');
    expect(cut).toMatchObject({ problem: 'too-long', builtIn: false });
    expect(t.change('playbook', { text: 'short' }, cut.text)).toMatchObject({ saved: false });
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe(long);
    expect(t.change('playbook', 'shipped', cut.text)).toMatchObject({ saved: true });

    fs.rmSync(t.pathOf('workerBrief'), { force: true });
    fs.mkdirSync(t.pathOf('workerBrief')); // there, and cannot be read
    expect(t.read('workerBrief').problem).toBe('unreadable');
    expect(t.change('workerBrief', { text: 'mine' }, V1.workerBrief)).toMatchObject({ saved: false });
    expect(t.change('workerBrief', 'shipped', V1.workerBrief)).toMatchObject({ saved: false });
    expect(t.fileFor('workerBrief')).toBeNull();
  });

  it('a file with Windows line endings keeps them when a text box saves it', () => {
    const t = make(tempDir('sb-pm-'));
    const lines = (...l: string[]): string => l.join(String.fromCharCode(13, 10));
    fs.writeFileSync(t.pathOf('playbook'), lines('# A', 'b', ''));
    expect(t.write('playbook', ['# A', 'c', ''].join(String.fromCharCode(10)))).toBe(true);
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe(lines('# A', 'c', ''));
    expect(t.fileFor('playbook')).toBe(t.pathOf('playbook'));
  });

  it('a folder that cannot be made costs the files and nothing else', () => {
    const file = path.join(tempDir('sb-pm-'), 'taken');
    fs.writeFileSync(file, '');
    const t = make(path.join(file, 'pm-sessions'));
    expect(() => t.ensure()).not.toThrow();
    expect(t.read('playbook').text).toBe('# One\n');
    expect(t.write('playbook', 'x')).toBe(false);
  });
});
