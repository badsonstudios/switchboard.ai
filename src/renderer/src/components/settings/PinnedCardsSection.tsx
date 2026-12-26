// Settings ▸ Sessions ▸ Where pinned cards sit (issue 2253). Built like
// ListLookSection: the choice lives in the renderer's own store
// (`lib/pinned-cards`), and the cards behind the dialog move at once.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { PINNED_CARDS, PINNED_CARDS_ITEM, setPinnedCards, usePinnedCards, type PinnedCards } from '../../lib/pinned-cards';
import { SettingItem } from './controls';

export function PinnedCardsSection(): React.JSX.Element {
  const { t } = useTranslation();
  const where = usePinnedCards();
  // the id prefix, for the reason TaskLabelSizeSection gives (#654)
  const fieldId = React.useId();
  const option = (w: PinnedCards): React.JSX.Element => (
    <label
      key={w}
      htmlFor={`${fieldId}p-${w}`}
      style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 8px', alignItems: 'start', cursor: 'pointer' }}
    >
      <input
        id={`${fieldId}p-${w}`}
        data-pinned-cards-option={w}
        type="radio"
        name={`${fieldId}where`}
        checked={where === w}
        onChange={() => setPinnedCards(w)}
        style={{ marginBlockStart: 2 }}
      />
      <span style={{ fontSize: 11.5 }}>{t(`pinnedCards.${w}`)}</span>
      <span />
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t(`pinnedCards.${w}Note`)}</span>
    </label>
  );
  return (
    <SettingItem item={PINNED_CARDS_ITEM} label={t('pinnedCards.title')} blurb={t('pinnedCards.blurb')}>
      <div
        data-settings-block={PINNED_CARDS_ITEM}
        role="radiogroup"
        aria-label={t('pinnedCards.title')}
        style={{ display: 'grid', gap: 12 }}
      >
        {PINNED_CARDS.map(option)}
      </div>
    </SettingItem>
  );
}
