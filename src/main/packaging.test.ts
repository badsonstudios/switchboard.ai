// P2-E19-01 — the packaging config's load-bearing promises, asserted.
//
// `npm run package` takes minutes and needs Windows, so it cannot be a CI job
// on every PR. That makes electron-builder.config.js exactly the kind of file
// that rots invisibly: nothing reads it between releases, and the first thing
// that notices a broken one is a human running an installer. So the parts of
// it that are PROMISES — the item's own done-when clauses, and the one
// assumption that would silently break the app — are checked here, where they
// run in half a second on every push.
//
// The sibling of src/main/check-scripts.test.ts, and for the same reason: a
// decision nothing re-checks is a decision that quietly stops being true.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  APP_USER_MODEL_ID,
  DEV_TOAST_ACTIVATOR_CLSID,
  START_MENU_SHORTCUT_NAME,
  TOAST_ACTIVATOR_CLSID,
} from '../shared/app-identity';
import { BUNDLED_INTO_MAIN } from '../build/bundled-deps';
import { MANUAL_ENTRY_PAGE } from '../shared/ipc/fs';
import { bundledManualDir, MANUAL_RESOURCE_DIR } from './fs/manual-dir';
import { RIPGREP_RESOURCE_DIR, ripgrepBinary } from './fs/search/rg-binary';

const root = process.cwd();
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

/**
 * The name matters. app-builder-lib auto-discovers `electron-builder.<ext>`
 * and nothing else — the widely-copied `electron-builder.config.js` is
 * IGNORED without an explicit `--config`, and electron-builder's response to
 * finding no config is to build a defaults-only installer rather than to
 * complain. That happened once while this item was being written, which is why
 * the filename is asserted rather than assumed.
 */
const CONFIG_FILE = 'electron-builder.js';

/**
 * The config is a CommonJS module (it is commented, which JSON cannot be), so
 * it is EVALUATED by node rather than parsed — the same bytes electron-builder
 * itself will run, not a regex's guess at them.
 */
function loadConfig(): Record<string, unknown> {
  const json = execFileSync(
    process.execPath,
    ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(`./${CONFIG_FILE}`)})))`],
    { cwd: root, encoding: 'utf8' }
  );
  return JSON.parse(json) as Record<string, unknown>;
}

const config = loadConfig();
const pkg = JSON.parse(read('package.json')) as {
  version: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
};
const nsis = config.nsis as Record<string, unknown>;
const win = config.win as Record<string, unknown>;
const files = config.files as string[];
/** Markdown in `docs/manual` that is about WRITING the manual, not part of it. */
const NOT_SHIPPED = ['_template.md', 'README.md'];

describe('packaging config (P2-E19-01)', () => {
  it('is reachable as `npm run package`', () => {
    expect(pkg.scripts.package).toBeDefined();
  });

  it('has a filename electron-builder actually looks for', () => {
    // app-builder-lib/out/util/config/load.js → findAndReadConfig. Renaming
    // this file to anything outside that list does not error; it silently
    // packages every default instead.
    const AUTO_DISCOVERED = [
      'electron-builder.yml',
      'electron-builder.yaml',
      'electron-builder.json',
      'electron-builder.json5',
      'electron-builder.toml',
      'electron-builder.js',
      'electron-builder.cjs',
      'electron-builder.ts',
    ];
    expect(AUTO_DISCOVERED).toContain(CONFIG_FILE);
    expect(fs.existsSync(path.join(root, CONFIG_FILE))).toBe(true);
  });

  it('identifies the app', () => {
    // appId is what Windows keys the install, the shortcut and (later) the
    // upgrade on. Changing it after a release orphans every installed copy.
    expect(config.appId).toBe('com.badsonstudios.switchboard');
    expect(config.productName).toBe('switchboard');
  });

  it('the RUNNING app claims the same identity the installer stamps (#471)', () => {
    // Windows files a toast under the process's AppUserModelID and matches it
    // against the AUMID on the Start-Menu shortcut. The installer writes
    // `${APP_ID}` onto that shortcut (app-builder-lib/templates/nsis/include/
    // installer.nsh -> WinShell::SetLnkAUMI, with APP_ID = appInfo.id = appId
    // below), and `main/index.ts` calls `app.setAppUserModelId` with the
    // constant asserted here. If the two ever disagree, a packaged build's
    // notifications go back to being filed under "Electron" — silently, on
    // Windows only, in a path no unit test exercises. So they are pinned
    // together, in the one file that already reads both.
    expect(APP_USER_MODEL_ID).toBe(config.appId);
    expect(read(path.join('src', 'main', 'index.ts'))).toContain(
      'app.setAppUserModelId(APP_USER_MODEL_ID)'
    );
  });

  it('the installer registers the SAME toast activator the app claims and stamps (#675)', () => {
    // Three places carry one CLSID: the running app (setToastActivatorCLSID),
    // the Start-menu shortcut the app stamps at boot, and the COM server the
    // installer registers. If the installer's drifts, a press in the Action
    // Center starts nothing when the app is closed, on Windows only, in a path
    // no automated test can press.
    expect(nsis.include).toBe('build/installer.nsh');
    const nsh = read(path.join('build', 'installer.nsh'));
    expect(nsh).toContain(`!define SB_TOAST_ACTIVATOR_CLSID "${TOAST_ACTIVATOR_CLSID}"`);
    expect(nsh).toContain('!macro customInstall');
    expect(nsh).toContain('!macro customUnInstall');
    expect(nsh).toContain('LocalServer32');
    // the shortcut the app stamps is the one the installer names
    expect(nsis.shortcutName).toBe(START_MENU_SHORTCUT_NAME);
    // braces, because that is how the registry key is spelled
    expect(TOAST_ACTIVATOR_CLSID).toMatch(/^[{][0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}[}]$/);
    expect(DEV_TOAST_ACTIVATOR_CLSID).not.toBe(TOAST_ACTIVATOR_CLSID);
    const main = read(path.join('src', 'main', 'index.ts'));
    expect(main).toContain('app.setToastActivatorCLSID(toastActivatorClsid)');
    expect(main).toContain('Notification.handleActivation(');
  });

  it('installs PER-USER, which is what makes it UAC-free', () => {
    // The item's headline done-when. perMachine would put the app under
    // Program Files and produce an elevation prompt on every install and every
    // auto-update — the thing E19-04's silent install cannot survive.
    expect(nsis.perMachine).toBe(false);
    expect(nsis.oneClick).toBe(true);
  });

  it('produces the artifact name the release + update items expect', () => {
    // E19-02 uploads this name and E19-03/04 look for it. The literal
    // `${version}` is electron-builder's macro, not a template hole.
    expect(nsis.artifactName).toBe('switchboard-Setup-${version}.exe');
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('unpacks NOTHING from the asar — there is no native code to unpack (#952)', () => {
    // This was THE assertion of P2-E19-01: Windows cannot LoadLibrary a `.node`
    // or `.dll` out of app.asar, and winpty spawned `winpty-agent.exe` as a real
    // process from a real path — so a packaged app with node-pty inside the
    // archive opened no terminals at all.
    //
    // node-pty was the only native dependency and it is gone. `asarUnpack` is
    // therefore absent, and asserting its ABSENCE is worth as much as asserting
    // its contents used to be: if a native module comes back without one, the
    // packaged app fails at runtime on Windows with "failed to load native
    // module", which is exactly the class of bug no unit test and no dev run
    // reaches.
    expect(config.asarUnpack).toBeUndefined();
  });

  it('ships an icon that exists and is a real .ico with a 256px entry', () => {
    const icon = String(win.icon);
    const buf = fs.readFileSync(path.join(root, icon));
    expect(buf.readUInt16LE(0)).toBe(0); // reserved
    expect(buf.readUInt16LE(2)).toBe(1); // type 1 = icon
    const count = buf.readUInt16LE(4);
    expect(count).toBeGreaterThan(0);
    // width byte 0 means 256 — electron-builder rejects a Windows icon whose
    // largest entry is smaller than that
    const widths = Array.from({ length: count }, (_, i) => buf[6 + 16 * i]);
    expect(widths).toContain(0);
  });

  it('targets nsis on Windows only (E19 decision 3)', () => {
    const targets = win.target as Array<{ target: string }>;
    expect(targets.map((t) => t.target)).toContain('nsis');
    expect(config.mac).toBeUndefined();
    expect(config.linux).toBeUndefined();
  });

  it('never publishes anything, anywhere (#273)', () => {
    // `null`, NOT absent. app-builder-lib's getPublishConfigs returns null the
    // moment it sees an explicit null and stops before resolving a provider.
    // With the key missing, electron-builder 26 escalates an unset policy to
    // `onTagOrDraft` on CI detection, infers a github provider from the git
    // remote to write update info, and kills a fully-successful build with
    // "GitHub Personal Access Token is not set" — which is exactly what
    // release.yml's first dry run did. Releases are made by `gh release create`
    // in the release job and by nothing else (E19 decision 2).
    expect('publish' in config, `${CONFIG_FILE} must set publish explicitly`).toBe(true);
    expect(config.publish).toBeNull();
  });

  it('says so at the invocation site too, so CI never escalates the policy', () => {
    // Belt and braces, and the thing electron-builder's own warning asks for:
    // with `--publish never` the implicit-publishing branch is never taken at
    // all, so the CI log stops claiming publishing was triggered. The
    // pass-through args follow it, so `npm run package -- --dir` still works.
    const script = read('scripts/package.js').replace(/\s+/g, ' ');
    expect(script).toContain("'--publish', 'never', ...process.argv.slice(2)");
  });

  it('writes to dist/, and dist/ is gitignored', () => {
    const dirs = config.directories as { output: string };
    expect(dirs.output).toBe('dist');
    expect(read('.gitignore').split(/\r?\n/)).toContain('dist/');
  });

  it('ships the build output and the manifest', () => {
    expect(files).toContain('out/**');
    expect(files).toContain('package.json');
  });

  it('ships the user manual BESIDE the app, where Help ▸ User manual looks for it', () => {
    // Three things have to agree and nothing else checks that they do: the
    // folder the installer copies, the folder main opens when packaged, and the
    // page it opens first. Get one wrong and the dev build — which reads
    // `docs/manual` directly — keeps working while the installed app's Help
    // item does nothing.
    const extra = config.extraResources as Array<{ from: string; to: string; filter: string[] }>;
    const manual = extra.find((r) => r.to === MANUAL_RESOURCE_DIR);
    expect(manual).toBeDefined();
    expect(manual?.from).toBe('docs/manual');
    // real files, not asar members: the scope check, the file watch and Open
    // externally all need a path the OS can answer
    expect(files.some((f) => f.includes('docs/manual'))).toBe(false);
    expect(manual?.filter).toContain('*.md');
    // the page-writing skeleton is not a page, and neither is the index that
    // tells CONTRIBUTORS how pages get written
    for (const notAPage of NOT_SHIPPED) expect(manual?.filter).toContain(`!${notAPage}`);
    expect(fs.existsSync(path.join(root, 'docs/manual', MANUAL_ENTRY_PAGE))).toBe(true);
    // and main looks in the same place the installer puts it: `extraResources`
    // lands under the resources folder, and an unpackaged run reads the repo
    const args = { resourcesPath: path.join('R', 'resources'), appPath: path.join('A', 'repo') };
    expect(bundledManualDir({ ...args, packaged: true })).toBe(
      path.join('R', 'resources', manual?.to ?? '')
    );
    expect(bundledManualDir({ ...args, packaged: false })).toBe(
      path.join('A', 'repo', manual?.from ?? '')
    );
  });

  it('ships ripgrep BESIDE the app, where the Search view starts it (issue 2094)', () => {
    // Same three-way agreement as the manual: what is copied, where to, and where a
    // packaged build looks. An unpackaged run uses npm's copy and would notice nothing.
    const extra = config.extraResources as Array<{ from: string; to: string; filter?: string[] }>;
    const rg = extra.find((r) => r.to === RIPGREP_RESOURCE_DIR);
    expect(rg?.from).toBe(`node_modules/@vscode/ripgrep-${process.platform}-x64/bin`);
    const at = { resourcesPath: path.join('R', 'resources'), appPath: root, platform: process.platform, arch: 'x64' };
    const packaged = ripgrepBinary({ ...at, packaged: true });
    expect(path.dirname(packaged)).toBe(path.join('R', 'resources', RIPGREP_RESOURCE_DIR));
    const fromNpm = ripgrepBinary({ ...at, packaged: false });
    expect(path.dirname(fromNpm)).toBe(path.join(root, rg?.from ?? ''));
    expect(path.basename(packaged)).toBe(path.basename(fromNpm));
    // the installer is x64 whatever machine builds it
    expect((win.target as Array<{ arch: string[] }>)[0].arch).toEqual(['x64']);
    // a program is never inside the archive
    expect(files.some((f) => !f.startsWith('!') && f.includes('ripgrep'))).toBe(false);
  });

  it('ships ripgrep’s licences with it, and no install script fetches the program', () => {
    const extra = config.extraResources as Array<{ from: string; to: string }>;
    const notice = extra.find((r) => r.to === `${RIPGREP_RESOURCE_DIR}/LICENSES.txt`);
    const text = read(notice?.from ?? '');
    for (const owner of ['Andrew Gallant', 'Microsoft Corporation', 'University of Cambridge']) expect(text).toContain(owner);
    const lock = JSON.parse(read('package-lock.json')) as {
      packages: Record<string, { hasInstallScript?: boolean; version?: string }>;
    };
    const ours = Object.entries(lock.packages).filter(([name]) => name.startsWith('node_modules/@vscode/ripgrep'));
    expect(ours.length).toBeGreaterThan(2);
    expect(ours.filter(([, p]) => p.hasInstallScript)).toEqual([]);
    // exact, so an update that changes how the program arrives is somebody's decision
    expect(pkg.dependencies['@vscode/ripgrep']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('every link between manual pages lands on a page the installer ships', () => {
    // The folder is granted so these links work; a link OUT of it — to
    // `../DESIGN.md`, say — would be a dead one for every user who was not
    // handed the repository, and so would a link to the skeleton.
    const dir = path.join(root, 'docs/manual');
    const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !NOT_SHIPPED.includes(f));
    expect(pages).toContain(MANUAL_ENTRY_PAGE);
    const dead: string[] = [];
    for (const page of pages) {
      const text = fs.readFileSync(path.join(dir, page), 'utf8');
      // `](target)` and `](target "title")` — the target ends at whitespace
      for (const m of text.matchAll(/\]\(([^)\s]+)[^)]*\)/g)) {
        const target = m[1].split('#')[0];
        if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // anchor or a URL
        // a picture (#1082): shipped from `img/`, and it has to be on disk
        if (/^img\/[^/]+\.png$/.test(target) && fs.existsSync(path.join(dir, target))) continue;
        if (!pages.includes(target)) dead.push(`${page} -> ${m[1]}`);
      }
    }
    expect(dead).toEqual([]);
  });

  it('ships the pictures the pages show, and no picture nothing shows (#1082)', () => {
    const extra = config.extraResources as Array<{ to: string; filter: string[] }>;
    expect(extra.find((r) => r.to === MANUAL_RESOURCE_DIR)?.filter).toContain('img/*.png');
    const dir = path.join(root, 'docs/manual');
    const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !NOT_SHIPPED.includes(f));
    const shown = new Set<string>();
    for (const page of pages) {
      const text = fs.readFileSync(path.join(dir, page), 'utf8');
      for (const m of text.matchAll(/\]\((img\/[^)\s]+)\)/g)) shown.add(m[1]);
    }
    const imgDir = path.join(dir, 'img');
    const onDisk = fs.existsSync(imgDir)
      ? fs.readdirSync(imgDir).map((f) => `img/${f}`)
      : [];
    // there ARE pictures — an empty folder would pass everything below
    expect(onDisk.length).toBeGreaterThan(0);
    // an orphan is a megabyte in every installer for a picture nobody sees
    expect(onDisk.filter((f) => !shown.has(f))).toEqual([]);
    // and the installer's filter is `img/*.png` — anything else would not ship
    expect(onDisk.filter((f) => !f.endsWith('.png'))).toEqual([]);
  });

  it('every page has a way back to Contents, at the top and at the bottom (#1082)', () => {
    // Owner, 2026-10-03. Help ▸ User manual opens Contents; a page you reached
    // from it — or from a link three pages deep — must not be a dead end.
    const dir = path.join(root, 'docs/manual');
    const pages = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md') && !NOT_SHIPPED.includes(f) && f !== MANUAL_ENTRY_PAGE);
    const missing: string[] = [];
    for (const page of pages) {
      const lines = fs.readFileSync(path.join(dir, page), 'utf8').trimEnd().split(/\r?\n/);
      if (!lines[0].includes(`href="${MANUAL_ENTRY_PAGE}"`)) missing.push(`${page}: top`);
      if (!lines[lines.length - 1].includes(`(${MANUAL_ENTRY_PAGE})`)) missing.push(`${page}: bottom`);
    }
    expect(missing).toEqual([]);
    // …and Contents itself reaches every page
    const contents = fs.readFileSync(path.join(dir, MANUAL_ENTRY_PAGE), 'utf8');
    expect(pages.filter((page) => !contents.includes(`(${page})`))).toEqual([]);
  });
});

/**
 * The one assumption in `files` that can break the packaged app silently.
 *
 * The allowlist ships node-pty and nothing else from node_modules, because
 * electron-vite bundles everything that is not native. That is true TODAY. The
 * day someone adds a runtime dependency to main or preload — anything
 * `externalizeDepsPlugin` will leave as a bare `require()` — the dev build
 * keeps working (node_modules is right there) and only the INSTALLED app
 * throws MODULE_NOT_FOUND, which is the worst possible place to find out.
 *
 * So: derive the set from the source, and fail here instead.
 */
describe('the node_modules allowlist covers what the main-process bundle imports', () => {
  /** every .ts under a dir, excluding vitest files */
  function sources(dir: string): string[] {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) return [];
    return fs
      .readdirSync(abs, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? sources(path.join(dir, e.name))
          : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')
            ? [path.join(dir, e.name)]
            : []
      );
  }

  /** `foo`, `foo/bar` and `@scope/foo/bar` all resolve to their package root */
  function packageRoot(spec: string): string {
    const parts = spec.split('/');
    return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  }

  const SPECIFIER = /(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g;

  // src/shared is in the scan because it is BUNDLED INTO main: a dependency
  // imported there becomes an external `require()` in main's output just as
  // surely as one imported by src/main itself.
  const imported = new Set<string>();
  for (const file of [...sources('src/main'), ...sources('src/preload'), ...sources('src/shared')]) {
    for (const m of read(file).matchAll(SPECIFIER)) {
      const spec = m[1];
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      imported.add(packageRoot(spec));
    }
  }

  // `dependencies` only: electron and every devDependency are supplied by the
  // runtime or compiled away, and node builtins are not packages at all.
  //
  // MINUS the ones the main bundle INLINES (#471). `externalizeDepsPlugin` is
  // told to leave i18next + i18next-icu alone, so they are inside
  // `out/main/index.js` and there is nothing to ship — see
  // `src/build/bundled-deps.ts` for why those two, and only those two.
  const runtimeDeps = [...imported]
    .filter((d) => d in pkg.dependencies && !BUNDLED_INTO_MAIN.includes(d))
    .sort();

  const shipped = (dep: string) =>
    files.some((p) => !p.startsWith('!') && p.startsWith(`node_modules/${dep}/`));

  // ⚠️ THE LIST IS LEGITIMATELY EMPTY NOW, WHICH IS EXACTLY WHAT THIS GUARD WAS
  // BUILT TO DISTINGUISH FROM A BROKEN SCAN (#952).
  //
  // It used to assert `runtimeDeps` contained `node-pty` — "the whole reason this
  // file exists; if the scan stops seeing it, the scan is broken, not the config".
  // node-pty is gone, the app ships no native module, and nothing in main or
  // preload `require()`s a bare specifier at runtime any more. So an empty list is
  // the truth, and the old assertion would now fail on a working scan.
  //
  // Replaced with a check on the SCAN rather than on its result: the import walk
  // must still be finding imports at all. If `imported` is empty the scan is
  // broken; if it is non-empty and `runtimeDeps` is empty, the app genuinely has
  // no external runtime dependency — and `electron-builder.js`'s allowlist says
  // the same thing, which is the pair this file exists to keep honest.
  it('the import scan is really walking the bundles (not silently finding nothing)', () => {
    expect(imported.size).toBeGreaterThan(0);
  });

  it('records that the app ships no external runtime dependency', () => {
    // A deliberate claim, not an accident: add one to main/preload/shared without
    // listing it in `electron-builder.js` and the test below goes red. This line
    // is what makes an empty allowlist readable as a decision.
    expect(runtimeDeps).toEqual([]);
  });

  it('every runtime dependency of main/preload is in the packaged files list', () => {
    const missing = runtimeDeps.filter((d) => !shipped(d));
    expect(
      missing,
      `main/preload require these at runtime but ${CONFIG_FILE}'s \`files\` allowlist does not ` +
        'ship them — the installed app would throw MODULE_NOT_FOUND. Add a ' +
        '`node_modules/<pkg>/**` pattern (and asarUnpack it if it is native).'
    ).toEqual([]);
  });

  it('the allowlist has no entries for packages nothing imports', () => {
    // The other direction: a pattern left behind for a dependency that was
    // dropped ships dead weight and reads like a requirement.
    const stale = files
      .filter((p) => !p.startsWith('!') && p.startsWith('node_modules/'))
      .map((p) => packageRoot(p.slice('node_modules/'.length)))
      .filter((d, i, a) => a.indexOf(d) === i)
      .filter((d) => !runtimeDeps.includes(d));
    expect(stale, 'shipped but never imported by main or preload').toEqual([]);
  });

  it('the bundled-in deps are really excluded from externalization (#471)', () => {
    // The list is only true because the vite config says so. If someone
    // deletes the `exclude`, `require('i18next-icu')` comes back — and with it
    // a `require('intl-messageformat')` for a package this app does not
    // declare, which is a MODULE_NOT_FOUND the moment a packaged build tries
    // to compose a notification. The scan above would say nothing, because it
    // skips exactly these names.
    // A byte-exact grep of one config line — there is no way to introspect a
    // vite plugin's options from here, so reformatting that line breaks this
    // test. That is the trade: a brittle pin beats no pin on a fact whose only
    // symptom is a packaged-build crash.
    const config = read('electron.vite.config.ts');
    expect(config).toContain('externalizeDepsPlugin({ exclude: [...BUNDLED_INTO_MAIN] })');
    // …and they are genuinely imported, or the list is a lie in the other
    // direction: two names excluded from externalization for nothing.
    for (const dep of BUNDLED_INTO_MAIN) {
      expect(imported.has(dep), `${dep} is in BUNDLED_INTO_MAIN but nothing imports it`).toBe(true);
    }
  });

  it('no PEER of a bundled dep has been declared, which would re-externalize it', () => {
    // The hole in the direction someone will actually walk. `intl-messageformat`
    // is i18next-icu's peer, and the ONLY reason `externalizeDepsPlugin` leaves
    // it alone is that it is not in `dependencies`. The obvious future tidy-up
    // — "this peer is undeclared, let's declare it" — turns it into a bare
    // `require()` from `out/main/index.js`, and nothing above would notice:
    // that scan only reads `src/**`, and nothing in `src` imports it by name.
    // The symptom is MODULE_NOT_FOUND from inside a notification, in a packaged
    // build, on Windows.
    //
    // If you do want to declare one, that is fine — add it to
    // BUNDLED_INTO_MAIN in the same commit and this test goes quiet.
    const peers = new Set<string>();
    for (const dep of BUNDLED_INTO_MAIN) {
      const meta = JSON.parse(read(path.join('node_modules', dep, 'package.json'))) as {
        peerDependencies?: Record<string, string>;
      };
      for (const peer of Object.keys(meta.peerDependencies ?? {})) peers.add(peer);
    }
    // The witness: a scan that found no peers would make the assertion vacuous.
    expect(peers.has('intl-messageformat')).toBe(true);
    const declaredButNotBundled = [...peers].filter(
      (p) => p in pkg.dependencies && !BUNDLED_INTO_MAIN.includes(p)
    );
    expect(
      declaredButNotBundled,
      'these are peers of a bundle-inlined package AND declared dependencies, so ' +
        'externalizeDepsPlugin will emit a bare require() for them. Add them to ' +
        'BUNDLED_INTO_MAIN, or ship them in the files allowlist.'
    ).toEqual([]);
  });

  it('nothing bundled into main is ALSO shipped as node_modules', () => {
    // Dead weight that reads like a requirement — the same complaint the stale
    // -allowlist test makes, for the packages the stale test can no longer see.
    const both = BUNDLED_INTO_MAIN.filter((d) => shipped(d));
    expect(both, 'inlined into out/main and shipped again in files').toEqual([]);
  });
});
