// Settings ▸ Appearance ▸ Conversation text size (#1663): the conversation and
// the prompt box, bigger or smaller, without the rest of the window.
//
// Self-contained, like `ProjectColoursSection`: the size lives in its own store
// (`lib/conversation-text-size`), so this section reads and writes it directly
// and the dialog passes it nothing. The conversation behind the modal changes
// the moment a button is pressed, which is the preview — no Save button.
//
// Buttons that STEP rather than a slider or a list of sizes: they are the same
// three actions the shortcuts are, so what you learn here is what the keys do,
// and each button's tooltip names its key.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CONVERSATION_TEXT_BINDINGS,
  canChangeConversationText,
  stepConversationTextSize,
  useConversationTextSize,
  type ConversationTextAction,
} from '../../lib/conversation-text-size';
import { formatBinding, type Platform } from '../../../../shared/accelerators';
import { SettingItem } from './controls';

function platform(): Platform {
  const p = (window as unknown as { switchboard?: { platform?: string } }).switchboard?.platform;
  return p === 'darwin' ? 'darwin' : 'other';
}

export function ConversationTextSizeSection(): React.JSX.Element {
  const { t } = useTranslation();
  const size = useConversationTextSize();

  const button = (action: ConversationTextAction): React.JSX.Element => {
    const label = t(`conversationTextSize.${action}`);
    const can = canChangeConversationText(size, action);
    return (
      <button
        type="button"
        data-conversation-text-action={action}
        onClick={() => stepConversationTextSize(action)}
        disabled={!can}
        title={t('conversationTextSize.shortcut', { label, keys: formatBinding(CONVERSATION_TEXT_BINDINGS[action], platform()) })}
        style={{
          background: 'var(--chip)',
          color: 'var(--text)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-chip)',
          padding: '4px 12px',
          cursor: can ? 'pointer' : 'default',
          opacity: can ? 1 : 0.55,
          fontFamily: 'var(--font-ui)',
          fontSize: 11.5,
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <SettingItem
      item="conversation-text-size"
      label={t('conversationTextSize.title')}
      blurb={t('conversationTextSize.blurb')}
    >
      <div
        data-settings-block="conversation-text-size"
        role="group"
        aria-label={t('conversationTextSize.title')}
        style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
      >
        {button('smaller')}
        {/* the readout is announced when it changes, so a screen-reader user
            pressing Bigger hears where it landed */}
        <span
          data-conversation-text-size={size}
          aria-live="polite"
          aria-label={t('conversationTextSize.current', { size })}
          style={{ fontSize: 11.5, minInlineSize: '3.5em', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}
        >
          {t('conversationTextSize.percent', { size })}
        </span>
        {button('bigger')}
        {button('reset')}
      </div>
    </SettingItem>
  );
}
