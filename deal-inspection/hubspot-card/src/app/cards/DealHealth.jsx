import React, { useEffect, useState } from 'react';
import {
  Accordion, BarChart, Button, Divider, EmptyState, ErrorState, Flex, Heading,
  LineChart, LoadingSpinner, ProgressBar, Statistics, StatisticsItem,
  StatisticsTrend, Tag, Text, Tile, hubspot,
} from '@hubspot/ui-extensions';

/**
 * Deal health card.
 *
 * Reads one endpoint (GET /api/card/health) and renders it. All scoring and
 * every next-best-action rule lives in the backend (backend/src/engine), so
 * the same numbers are available to a report, a Slack digest or a test. This
 * file only lays them out.
 *
 * Read-only by design: nothing here writes to the record.
 */

// Replace with your deployed backend. It must also be listed under
// permittedUrls.fetch in ../app-hsmeta.json.
const BACKEND = 'https://YOUR_BACKEND_URL';

const BAND_VARIANT = { healthy: 'success', watch: 'warning', 'at-risk': 'warning', critical: 'danger', won: 'success', lost: 'danger' };
const TAG_VARIANT = { healthy: 'success', watch: 'warning', 'at-risk': 'warning', critical: 'error', won: 'success', lost: 'error', unknown: 'default' };
const STATUS_VARIANT = { good: 'success', warn: 'warning', bad: 'danger', unknown: 'info' };
const PRIORITY_VARIANT = { now: 'error', 'this week': 'warning', soon: 'default' };
const KIND_ICON = { email: '✉', call: '☎', meeting: '📅', task: '☑', note: '✎', edit: '✎' };
const TYPE_LABEL = { email: 'Emails', call: 'Calls', meeting: 'Meetings', note: 'Notes' };

hubspot.extend(({ context }) => <DealHealth context={context} />);

function DealHealth({ context }) {
  const dealId = context.crm.objectId;
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let live = true;
    hubspot
      .fetch(`${BACKEND}/api/card/health?dealId=${dealId}`, { method: 'GET', timeout: 15000 })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Health service answered ${res.status}`);
        return res.json();
      })
      .then((data) => live && setState({ status: 'ready', data }))
      .catch((err) => live && setState({ status: 'error', message: err.message }));
    return () => { live = false; };
  }, [dealId]);

  if (state.status === 'loading') return <LoadingSpinner label="Reading the deal..." />;
  if (state.status === 'error') {
    return <ErrorState title="Deal health is unavailable">{state.message}</ErrorState>;
  }
  const h = state.data;
  const open = h.score != null;

  return (
    <Flex direction="column" gap="md">
      <Hero h={h} open={open} />
      {h.forecast && <Forecast f={h.forecast} />}
      <Actions actions={h.actions} />
      {open && <Dimensions dims={h.dimensions} />}
      <Momentum h={h} />
    </Flex>
  );
}

function Hero({ h, open }) {
  return (
    <Tile>
      <Flex direction="column" gap="sm">
        <Flex justify="between" align="center" wrap="wrap" gap="sm">
          <Flex direction="column" gap="flush">
            <Text variant="microcopy">Deal health</Text>
            <Heading>{open ? `${h.score} / 100` : h.bandLabel}</Heading>
          </Flex>
          <Tag variant={TAG_VARIANT[h.band] || 'default'}>{h.bandLabel}</Tag>
        </Flex>
        {open && <ProgressBar value={h.score} valueMax={100} variant={BAND_VARIANT[h.band]} />}
        <Text format={{ fontWeight: 'bold' }}>{h.headline}</Text>
      </Flex>
    </Tile>
  );
}

function Forecast({ f }) {
  const pct = (n) => `${Math.round(n * 100)}%`;
  const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
  const gap = Math.round((f.stageProbability - f.adjustedProbability) * 100);
  return (
    <Tile>
      <Statistics>
        <StatisticsItem label="CRM says" number={pct(f.stageProbability)} />
        <StatisticsItem label="Behaviour says" number={pct(f.adjustedProbability)}>
          {gap > 0 && <StatisticsTrend direction="decrease" value={`${gap} pts`} />}
        </StatisticsItem>
        <StatisticsItem label="Expected value" number={money(f.expected)} />
        <StatisticsItem label="Value at risk" number={money(f.atRisk)} />
      </Statistics>
    </Tile>
  );
}

function Actions({ actions }) {
  if (!actions?.length) return null;
  return (
    <Flex direction="column" gap="xs">
      <Heading>Next best actions</Heading>
      {actions.map((a) => (
        <Tile key={a.id}>
          <Flex direction="column" gap="xs">
            <Flex justify="between" align="center" gap="sm">
              <Text format={{ fontWeight: 'bold' }}>{`${a.rank}. ${KIND_ICON[a.kind] || ''} ${a.title}`}</Text>
              <Tag variant={PRIORITY_VARIANT[a.priority] || 'default'}>{a.priority}</Tag>
            </Flex>
            <Text variant="microcopy">{a.why}</Text>
            {a.draft && (
              <Accordion title={`Draft: ${a.draft.subject}`} defaultOpen={false}>
                <Text>{a.draft.body}</Text>
              </Accordion>
            )}
            {a.talkTrack && (
              <Accordion title="Talk track" defaultOpen={false}>
                {a.talkTrack.map((line, i) => <Text key={i}>{`• ${line}`}</Text>)}
              </Accordion>
            )}
          </Flex>
        </Tile>
      ))}
    </Flex>
  );
}

function Dimensions({ dims }) {
  return (
    <Flex direction="column" gap="xs">
      <Heading>What is driving the score</Heading>
      {dims.map((d) => (
        <Tile key={d.key} compact>
          <Flex direction="column" gap="flush">
            <Flex justify="between" align="center">
              <Text format={{ fontWeight: 'bold' }}>{d.label}</Text>
              <Text variant="microcopy">{d.score == null ? 'not enough data' : d.short}</Text>
            </Flex>
            {d.score != null && <ProgressBar value={d.score} valueMax={100} variant={STATUS_VARIANT[d.status]} />}
            <Text variant="microcopy">{d.evidence}</Text>
          </Flex>
        </Tile>
      ))}
    </Flex>
  );
}

function Momentum({ h }) {
  const hasActivity = h.timeline.some((w) => w.touches + w.note > 0);
  if (!hasActivity) {
    return <EmptyState title="No activity in the last ten weeks" layout="vertical" />;
  }
  // Long form for the stacked bar: one row per (week, type).
  const stacked = h.timeline.flatMap((w) =>
    Object.keys(TYPE_LABEL).map((t) => ({ week: w.label, type: TYPE_LABEL[t], count: w[t] })));
  const buyer = h.timeline.flatMap((w) => [
    { week: w.label, series: 'Our touches', count: w.touches - w.buyerReplies },
    { week: w.label, series: 'Buyer replies', count: w.buyerReplies },
  ]);
  return (
    <Flex direction="column" gap="sm">
      <Heading>Momentum, last ten weeks</Heading>
      <Divider />
      <LineChart
        data={buyer}
        axes={{
          x: { field: 'week', fieldType: 'category' },
          y: { field: 'count', fieldType: 'linear', options: { groupFieldByColor: 'series' } },
        }}
        options={{ title: 'Our touches vs buyer replies', showLegend: true, showTooltips: true }}
      />
      <BarChart
        data={stacked}
        axes={{
          x: { field: 'week', fieldType: 'category' },
          y: { field: 'count', fieldType: 'linear', options: { groupFieldByColor: 'type', stacking: 'stacked' } },
        }}
        options={{ title: 'What the activity was', showLegend: true, showTooltips: true }}
      />
      <Text variant="microcopy">
        {`Last touch: ${h.pulse.lastTouchDaysAgo == null ? 'never' : `${h.pulse.lastTouchDaysAgo} days ago`}. `
          + `Last buyer reply: ${h.pulse.lastBuyerDaysAgo == null ? 'none logged' : `${h.pulse.lastBuyerDaysAgo} days ago`}. `
          + `${h.pulse.contactsEngaged} of ${h.pulse.contactsKnown} associated contacts engaged.`}
      </Text>
    </Flex>
  );
}
