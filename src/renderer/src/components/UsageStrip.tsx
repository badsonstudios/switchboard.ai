// Live usage readout for a session card (P2-E7-01, #787). Tokens are the
// primary, exact signal. The dollar figure has TWO possible sources and the
// strip says which one it is showing: the provider's estimate while the session
// runs, the CLI's own number once it has ended — or no price at all, when the
// provider has none for this model (#1288). `costLine` owns that choice; this
// file only renders what it decided.
// `inline` renders just the spans (for embedding in the shared card header);
// otherwise it renders its own strip.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Usage, CliCost, formatTokens, costLine, thinkingPart } from '../lib/usage';
import { billsApiKey } from '../lib/api-key-billing';

export function UsageStrip(props: {
  usage: Usage;
  /** the provider's own estimate, from main; absent = no price (#1288) */
  estimateUsd?: number;
  cliCost?: CliCost;
  /**
   * The CLI's `system:init.apiKeySource` (issue 1920), as the card holds it.
   * Absent or `none`: the subscription wording, as before issue 1932.
   */
  apiKeySource?: string;
  inline?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const u = props.usage;
  const cost = costLine(u, props.estimateUsd, props.cliCost);
  const thinking = thinkingPart(u);
  // Four distinct tooltips, because the four cases make genuinely different
  // claims and a single "estimated cost" string would be a lie in three of them.
  // Three of them also say who pays, and that is a fifth claim (issue 1932): a
  // session the CLI reports on an API key is billed per token, so it gets the
  // `…ApiKey` twin of each rather than "billed by your subscription".
  const apiKey = billsApiKey(props.apiKeySource) ? 'ApiKey' : '';
  const costTitle =
    cost.source === 'none'
      ? t('usage.costTitleNone')
      : cost.source === 'cli'
      ? cost.floor
        ? t(`usage.costTitleCliFloor${apiKey}`)
        : t(`usage.costTitleCli${apiKey}`)
      : t(`usage.costTitleEstimate${apiKey}`);
  const body = (
    <>
      <span title={t('usage.inputTitle')}>{t('usage.input', { n: formatTokens(u.input) })}</span>
      <span title={t('usage.outputTitle')}>
        {t('usage.output', { n: formatTokens(u.output) })}
        {/* Inside the output span, not beside it: it is a part of that number (#789). */}
        {thinking && (
          <>
            {' '}
            <span
              title={t('usage.thinkingTitle', { pct: thinking.pct })}
              style={{ color: 'var(--muted)' }}
            >
              {t('usage.thinking', { n: formatTokens(thinking.tokens) })}
            </span>
          </>
        )}
      </span>
      <span title={t('usage.cacheTitle')} style={{ color: 'var(--muted)' }}>
        {t('usage.cache', { n: formatTokens(u.cacheRead) })}
      </span>
      <span title={costTitle}>{t('usage.cost', { cost: cost.text })}</span>
    </>
  );
  if (props.inline) {
    return <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>{body}</span>;
  }
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        paddingInline: 8,
        paddingBlock: 2,
        fontSize: 10,
        fontFamily: 'var(--font-mono)',
        color: 'var(--muted)',
        background: 'var(--panel2)',
        borderBlockEnd: '1px solid var(--border)',
      }}
    >
      {body}
      <span style={{ flex: 1 }} />
    </div>
  );
}
