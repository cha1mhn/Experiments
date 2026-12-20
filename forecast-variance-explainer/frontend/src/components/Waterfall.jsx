import React, { useMemo } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Cell, Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { money, signedMoney, REASON_LABEL } from '../utils/format';

/**
 * The bridge from last week's number to this week's.
 *
 * A waterfall is drawn with an invisible base bar holding each step at the
 * right height, and the visible bar on top of it. Start and end are grounded
 * at zero; the steps float.
 */
export default function Waterfall({ report, currency = 'GBP', maxSteps = 8 }) {
  const data = useMemo(() => {
    if (!report) return [];

    const steps = [...report.byReason]
      .filter((r) => Math.abs(r.impact) > 0.005)
      .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));

    const shown = steps.slice(0, maxSteps);
    const restImpact = steps.slice(maxSteps).reduce((s, r) => s + r.impact, 0);
    if (Math.abs(restImpact) > 0.005) {
      shown.push({ key: 'other', impact: restImpact, count: steps.length - maxSteps });
    }

    const rows = [{
      label: 'Last week', value: report.totals.prior, base: 0,
      display: report.totals.prior, kind: 'total',
    }];

    let running = report.totals.prior;
    for (const step of shown) {
      const base = step.impact >= 0 ? running : running + step.impact;
      rows.push({
        label: REASON_LABEL[step.key] || step.key,
        value: Math.abs(step.impact),
        base,
        display: step.impact,
        count: step.count,
        kind: step.impact >= 0 ? 'up' : 'down',
      });
      running += step.impact;
    }

    rows.push({
      label: 'This week', value: report.totals.current, base: 0,
      display: report.totals.current, kind: 'total',
    });
    return rows;
  }, [report, maxSteps]);

  if (!data.length) return null;

  const colour = { total: '#4b5563', up: '#12707E', down: '#B8461F' };

  return (
    <div className="card">
      <h2>How the number moved</h2>
      <ResponsiveContainer width="100%" height={340}>
        <BarChart data={data} margin={{ top: 16, right: 16, bottom: 48, left: 8 }}>
          <XAxis
            dataKey="label" interval={0} angle={-35} textAnchor="end"
            height={70} tick={{ fontSize: 12, fill: '#6b7280' }}
          />
          <YAxis
            tickFormatter={(v) => money(v, currency)}
            tick={{ fontSize: 12, fill: '#6b7280' }} width={90}
          />
          <Tooltip
            cursor={{ fill: 'rgba(0,0,0,.04)' }}
            formatter={(_v, _n, item) => {
              const d = item.payload;
              return [d.kind === 'total' ? money(d.display, currency) : signedMoney(d.display, currency),
                d.count ? `${d.label} (${d.count})` : d.label];
            }}
            labelFormatter={() => ''}
          />
          <ReferenceLine y={0} stroke="#d1d5db" />
          {/* The spacer that lifts each floating step into place. */}
          <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
          <Bar dataKey="value" stackId="w" radius={[3, 3, 0, 0]}>
            {data.map((d, i) => <Cell key={i} fill={colour[d.kind]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
