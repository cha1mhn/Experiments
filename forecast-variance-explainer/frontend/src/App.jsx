import React, { useCallback, useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import Waterfall from './components/Waterfall.jsx';
import Narrative from './components/Narrative.jsx';
import DealTable from './components/DealTable.jsx';
import { money } from './utils/format';

export default function App() {
  const [period, setPeriod] = useState('');
  const [explain, setExplain] = useState('plain');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const qs = new URLSearchParams();
      if (period) qs.set('period', period);
      if (explain === 'claude') qs.set('explain', 'claude');
      const res = await fetch(`/api/variance?${qs}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setData(body);
    } catch (e) {
      setError(e.message); setData(null);
    } finally {
      setLoading(false);
    }
  }, [period, explain]);

  useEffect(() => { load(); }, [load]);

  const totals = data?.report?.totals;

  return (
    <div className="app">
      <header>
        <div>
          <h1>Forecast Variance Explainer</h1>
          <p className="sub">
            What changed since last week, and why.
            {data?.report?.priorTakenOn && (
              <> {' '}<strong>{data.report.priorTakenOn}</strong> to <strong>{data.report.currentTakenOn}</strong></>
            )}
          </p>
        </div>
        <div className="controls">
          <input
            placeholder="Period, e.g. 2026-Q1"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
          <select value={explain} onChange={(e) => setExplain(e.target.value)}>
            <option value="plain">Plain narrative</option>
            <option value="claude">Rewritten by Claude</option>
          </select>
          <button onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
        </div>
      </header>

      {error && (
        <div className="card error">
          <strong>Could not build a variance.</strong>
          <p>{error}</p>
          <p className="dim">
            Two snapshots are needed. Post this week's forecast to
            <code> POST /api/variance/snapshots</code>, then come back next week.
          </p>
        </div>
      )}

      {totals && (
        <>
          <div className="kpis">
            <Kpi label="Last week" value={money(totals.prior)} />
            <Kpi label="This week" value={money(totals.current)} />
            <Kpi
              label="Change"
              value={`${totals.delta >= 0 ? '+' : '−'}${money(Math.abs(totals.delta))}`}
              tone={totals.delta >= 0 ? 'up' : 'down'}
              foot={totals.deltaPct === null ? null : `${totals.deltaPct > 0 ? '+' : ''}${totals.deltaPct}%`}
            />
            <Kpi label="Deals in period" value={`${totals.currentDealCount}`}
                 foot={`was ${totals.priorDealCount}`} />
          </div>

          <Narrative narrative={data.narrative} report={data.report} />
          <Waterfall report={data.report} />
          <DealTable report={data.report} />
        </>
      )}
      <Analytics />
    </div>
  );
}

function Kpi({ label, value, tone, foot }) {
  return (
    <div className="card kpi">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${tone || ''}`}>{value}</div>
      {foot && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}
