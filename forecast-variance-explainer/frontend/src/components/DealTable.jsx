import React, { useState } from 'react';
import { money, signedMoney, REASON_LABEL } from '../utils/format';

/** Every deal that moved, biggest impact first. */
export default function DealTable({ report, currency = 'GBP' }) {
  const [showAll, setShowAll] = useState(false);
  if (!report?.movements?.length) return null;

  const rows = showAll ? report.movements : report.movements.slice(0, 15);

  return (
    <div className="card">
      <h2>Deal by deal</h2>
      <table>
        <thead>
          <tr>
            <th>Deal</th><th>Owner</th><th>What changed</th>
            <th className="num">Was</th><th className="num">Now</th><th className="num">Impact</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                <span className="name">{m.name}</span>
                <span className={`tag ${m.impact >= 0 ? 'up' : 'down'}`}>
                  {REASON_LABEL[m.reason] || m.reason}
                </span>
              </td>
              <td className="dim">{m.ownerKey}</td>
              <td className="dim detail">{m.detail || '—'}</td>
              {/* A deal that left the period still has a value; it just no longer
                  counts towards this period, so showing the figure would imply
                  it does. */}
              <td className="num dim">
                {m.enteredPeriod ? <span className="out">not in period</span>
                  : m.before ? money(m.before.weighted, currency) : '—'}
              </td>
              <td className="num dim">
                {m.leftPeriod ? <span className="out">{m.after ? 'not in period' : 'gone'}</span>
                  : m.after ? money(m.after.weighted, currency) : '—'}
              </td>
              <td className={`num impact ${m.impact >= 0 ? 'up' : 'down'}`}>
                {signedMoney(m.impact, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {report.movements.length > 15 && (
        <button className="link" onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Show fewer' : `Show all ${report.movements.length}`}
        </button>
      )}
    </div>
  );
}
