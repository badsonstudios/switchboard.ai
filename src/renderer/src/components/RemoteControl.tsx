// Remote Control's three faces in the window (#1782): the phone badge every
// surface that draws a session shows while it is on, the card menu's rows that
// switch it, and the notice that says why it failed.
//
// THE BADGE IS THE SECURITY PROMISE. While Remote Control is on, the session
// can be read and driven by anyone signed in to the same Claude account, from
// outside this computer. So wherever the session is drawn — its tab, its card
// header, its row in the list, its pill on the strip — the badge is there,
// from the moment it starts connecting until the engine says it is off.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  dismissRemoteControlError,
  remoteControlErrorText,
  remoteControlTooltip,
  setRemoteControl,
  useRemoteControl,
} from '../lib/remote-control';
import { copyText } from '../lib/session-menu';

/** A phone, drawn: the same at every size and in every theme (`currentColor`). */
function PhoneGlyph({ size }: { size: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="4.25" y="1.5" width="7.5" height="13" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="12.1" r="0.9" fill="currentColor" />
    </svg>
  );
}

/**
 * The badge: nothing while Remote Control is off. Inside a control that
 * already has a name (a list row, a strip pill) it is `decorative` and the
 * control's own name says "Remote Control on" instead.
 */
export function RemoteControlBadge(props: {
  cardId: string | undefined;
  size?: number;
  decorative?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const view = useRemoteControl(props.cardId);
  if (!view.state) return null;
  const tip = remoteControlTooltip(t, view);
  return (
    <span
      data-testid="remote-control-badge"
      data-remote-state={view.state.status}
      {...(props.decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': tip })}
      title={tip}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        flexShrink: 0,
        // not (yet, or for the moment) linked is told by going quiet
        // (--muted), never by a fade: a fade cuts the contrast of something
        // meant to be seen (#1211)
        color: view.state.status === 'on' ? 'var(--status-working-ink)' : 'var(--muted)',
      }}
    >
      <PhoneGlyph size={props.size ?? 12} />
    </span>
  );
}

/** Is Remote Control on (or connecting) for this card? */
export function useRemoteControlOn(cardId: string | undefined): boolean {
  return !!useRemoteControl(cardId).state;
}

/** ", Remote Control on" for a control's spoken name, or nothing. */
export function useRemoteControlSpoken(cardId: string | undefined, label: string): string {
  const { t } = useTranslation();
  const view = useRemoteControl(cardId);
  return view.state ? t('remoteControl.spoken', { label }) : label;
}

/**
 * The card's ⋯ menu rows: the switch, and "Copy Remote Control link" while it
 * is on and the engine gave one. The caller shows these only when the
 * session's AI declares the `remoteControl` control, so another AI has no
 * such row at all.
 */
export function RemoteControlMenuRows(props: {
  liveId: string;
  cardId: string | undefined;
  /** the session's switchboard name: what the Claude app will list it as */
  sessionName: string;
  /** shut the menu */
  onDone: () => void;
  itemStyle: (disabled: boolean) => React.CSSProperties;
}): React.JSX.Element {
  const { t } = useTranslation();
  const view = useRemoteControl(props.cardId);
  const on = !!view.state;
  const connecting = view.state?.status === 'connecting';
  const link = view.state?.link;
  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        data-testid="card-remote-control"
        disabled={connecting}
        title={t('remoteControl.menuHint')}
        onClick={() => {
          props.onDone();
          void setRemoteControl(props.liveId, props.cardId, !on, props.sessionName);
        }}
        style={props.itemStyle(connecting)}
      >
        <span aria-hidden="true" style={{ marginInlineEnd: 6 }}>
          {on ? t('grid.checkedIcon') : t('grid.uncheckedIcon')}
        </span>
        {connecting ? t('remoteControl.menuConnecting') : t('remoteControl.menu')}
      </button>
      {on && !connecting && link && (
        <button
          type="button"
          data-testid="card-remote-control-copy"
          title={t('remoteControl.menuCopyLinkHint')}
          onClick={(e) => {
            // the window this menu is drawn in: a popped-out card's own
            copyText(e.currentTarget.ownerDocument.defaultView ?? window, link);
            props.onDone();
          }}
          style={props.itemStyle(false)}
        >
          {t('remoteControl.menuCopyLink')}
        </button>
      )}
    </>
  );
}

/**
 * Why Remote Control failed, in the session's own view, with the engine's
 * reason. The session itself carries on either way; this only says so.
 */
export function RemoteControlNotice(props: { liveId: string; cardId: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  const view = useRemoteControl(props.cardId);
  const text = remoteControlErrorText(t, view);
  if (!text) return null;
  return (
    <div
      role="alert"
      data-testid="remote-control-notice"
      data-remote-error={view.error?.during}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        margin: '4px 0',
        padding: '6px 8px',
        border: '1px solid var(--border)',
        borderInlineStart: '3px solid var(--status-crashed)',
        borderRadius: 6,
        background: 'var(--panel)',
        color: 'var(--text)',
        fontFamily: 'var(--font-ui)',
        fontSize: 11.5,
      }}
    >
      <span style={{ display: 'inline-flex', paddingBlockStart: 1, color: 'var(--muted)' }}>
        <PhoneGlyph size={12} />
      </span>
      <span style={{ flex: 1, minInlineSize: 0, overflowWrap: 'anywhere' }}>{text}</span>
      <button
        type="button"
        data-testid="remote-control-notice-dismiss"
        onClick={() => dismissRemoteControlError(props.liveId, props.cardId)}
        style={{
          flexShrink: 0,
          background: 'transparent',
          border: '1px solid var(--control-edge)',
          borderRadius: 'var(--radius-chip)',
          color: 'var(--text)',
          cursor: 'pointer',
          fontFamily: 'var(--font-ui)',
          fontSize: 11,
          padding: '1px 8px',
        }}
      >
        {t('remoteControl.dismiss')}
      </button>
    </div>
  );
}
