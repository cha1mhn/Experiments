import React from 'react';

/** The paragraph the VP reads. Everything else on the page supports it. */
export default function Narrative({ narrative, report }) {
  if (!narrative) return null;
  const delta = report?.totals?.delta ?? 0;

  return (
    <div className="card narrative">
      <div className={`headline ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`}>
        {narrative.headline}
      </div>
      <p className="summary">{narrative.summary}</p>
      <ul>
        {narrative.bullets.map((b, i) => <li key={i}>{b}</li>)}
      </ul>
      {narrative.caveat && <p className="caveat">{narrative.caveat}</p>}
      {narrative.polished && (
        <p className="note">Rewritten by {narrative.model}. Figures come from the engine.</p>
      )}
      {report && !report.reconciles && (
        <p className="caveat">This breakdown does not fully reconcile. Do not present it as complete.</p>
      )}
    </div>
  );
}
