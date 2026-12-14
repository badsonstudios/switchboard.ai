// Settings ▸ General ▸ Links to other apps (#1658): the kinds of link the user
// said "Always open" to in the prompt a `vscode://…` or `obsidian://…` link in
// a reply asks, each with a Remove button. A removed kind asks again on its
// next link.
//
// MAIN OWNS THE LIST. This section only shows what `links:appKinds` answers —
// already cleaned of anything hard-denied — and asks main to take one away.
// There is no Add here, on purpose: a kind is only ever added by the prompt,
// which shows the full link first.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../../shared/ipc/refusal';
import { SettingItem } from './controls';

type AppLinksBridge = {
  appLinkKinds(): Promise<string[]>;
  forgetAppLinkKind(scheme: string): Promise<string[]>;
};

function bridge(): AppLinksBridge | undefined {
  const files = (window as unknown as { switchboard?: { files?: Partial<AppLinksBridge> } }).switchboard?.files;
  return typeof files?.appLinkKinds === 'function' && typeof files.forgetAppLinkKind === 'function'
    ? (files as AppLinksBridge)
    : undefined;
}

/** Only a list of strings is a list; a refusal or anything else is "unknown". */
function kindsFrom(v: unknown): string[] | null {
  const a = answered(v);
  return Array.isArray(a) && a.every((k) => typeof k === 'string') ? a : null;
}

const smallButton: React.CSSProperties = {
  background: 'var(--chip)',
  color: 'var(--text)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-chip)',
  padding: '2px 7px',
  fontFamily: 'var(--font-ui)',
  fontSize: 11,
  cursor: 'pointer',
};

export function AppLinksSection(props: { open: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const [kinds, setKinds] = React.useState<string[] | null>(null);

  React.useEffect(() => {
    if (!props.open) return;
    let live = true;
    void bridge()
      ?.appLinkKinds()
      .then((v) => {
        if (live) setKinds(kindsFrom(v) ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [props.open]);

  const forget = async (scheme: string): Promise<void> => {
    const next = kindsFrom(await bridge()?.forgetAppLinkKind(scheme).catch(() => null));
    if (next) setKinds(next);
  };

  return (
    <SettingItem item="app-links" label={t('appLinks.settingTitle')} blurb={t('appLinks.settingBlurb')}>
      {kinds && kinds.length > 0 ? (
        <ul data-settings-field="appLinkKinds" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {kinds.map((k) => (
            <li key={k} data-app-link-kind={k} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, minInlineSize: '8em' }}>{k}</span>
              <button
                type="button"
                data-app-link-forget={k}
                aria-label={t('appLinks.removeLabel', { kind: k })}
                onClick={() => void forget(k)}
                style={smallButton}
              >
                {t('appLinks.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <span data-settings-field="appLinkKinds" data-empty style={{ fontSize: 11, color: 'var(--muted)' }}>
          {t('appLinks.none')}
        </span>
      )}
    </SettingItem>
  );
}
