import React from 'react';
import { Panel } from './Panel';
import type { EarningsMoveCalibration } from '../../stores/quant-store';
import { fmtNum, fmtPct } from '../../lib/format';

interface EarningsCalibrationStripProps {
  calibration: EarningsMoveCalibration;
  symbol: string;
}

export const EarningsCalibrationStrip: React.FC<EarningsCalibrationStripProps> = ({
  calibration,
  symbol,
}) => {
  const {
    rows,
    avgAbsMove1d,
    medianAbsMove1d,
    avgDrift5dPositiveSurprise,
    avgDrift5dNegativeSurprise,
    implied1SigmaMovePct,
    impliedOverRealizedRatio,
  } = calibration;

  if (rows.length === 0 && implied1SigmaMovePct === null) {
    return null;
  }

  return (
    <Panel
      title="Earnings Move Calibration"
      subtitle={`${symbol} · Implied 1σ vs trailing ${rows.length}Q post-earnings moves`}
      className="border-t t-border"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--border-hairline)] mb-2 border t-border">
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">Implied 1σ Move</div>
          <div className="num text-xs font-semibold text-[var(--accent-cyan)]">
            {implied1SigmaMovePct !== null ? `±${fmtPct(implied1SigmaMovePct, 1)}` : '—'}
          </div>
        </div>
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">Avg |1d| Realized</div>
          <div className="num text-xs font-semibold t-text">
            {avgAbsMove1d !== null ? fmtPct(avgAbsMove1d, 1) : '—'}
          </div>
        </div>
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">Median |1d| Move</div>
          <div className="num text-xs font-semibold t-text">
            {medianAbsMove1d !== null ? fmtPct(medianAbsMove1d, 1) : '—'}
          </div>
        </div>
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">IV / Realized Ratio</div>
          <div
            className={`num text-xs font-semibold ${
              impliedOverRealizedRatio === null
                ? 't-text-muted'
                : impliedOverRealizedRatio >= 1.1
                  ? 'text-[var(--accent-amber)]'
                  : 'text-[var(--accent-emerald)]'
            }`}
          >
            {impliedOverRealizedRatio !== null ? `${fmtNum(impliedOverRealizedRatio, 2)}×` : '—'}
          </div>
        </div>
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">5d Drift (+SUE)</div>
          <div
            className={`num text-xs font-semibold ${
              avgDrift5dPositiveSurprise === null
                ? 't-text-muted'
                : avgDrift5dPositiveSurprise >= 0
                  ? 'text-[var(--accent-emerald)]'
                  : 'text-[var(--accent-rose)]'
            }`}
          >
            {avgDrift5dPositiveSurprise !== null ? fmtPct(avgDrift5dPositiveSurprise, 2, true) : '—'}
          </div>
        </div>
        <div className="t-surface px-2.5 py-2">
          <div className="text-[10px] t-text-muted">5d Drift (−SUE)</div>
          <div
            className={`num text-xs font-semibold ${
              avgDrift5dNegativeSurprise === null
                ? 't-text-muted'
                : avgDrift5dNegativeSurprise >= 0
                  ? 'text-[var(--accent-emerald)]'
                  : 'text-[var(--accent-rose)]'
            }`}
          >
            {avgDrift5dNegativeSurprise !== null ? fmtPct(avgDrift5dNegativeSurprise, 2, true) : '—'}
          </div>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] font-mono border-collapse">
            <thead>
              <tr className="border-b t-border t-text-muted text-left">
                <th className="py-1 pr-2 font-medium">Announce</th>
                <th className="py-1 px-2 font-medium">Quarter</th>
                <th className="py-1 px-2 font-medium text-right">Surprise</th>
                <th className="py-1 px-2 font-medium text-right">1d Move</th>
                <th className="py-1 px-2 font-medium text-right">|1d| Move</th>
                <th className="py-1 pl-2 font-medium text-right">5d Drift</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.quarter}-${r.announcementDate}`} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]">
                  <td className="py-1 pr-2 t-text-secondary whitespace-nowrap">{r.announcementDate}</td>
                  <td className="py-1 px-2 t-text-muted whitespace-nowrap">{r.quarter}</td>
                  <td
                    className={`py-1 px-2 text-right num ${
                      r.surprisePct === null
                        ? 't-text-muted'
                        : r.surprisePct >= 0
                          ? 'text-[var(--accent-emerald)]'
                          : 'text-[var(--accent-rose)]'
                    }`}
                  >
                    {r.surprisePct !== null ? fmtPct(r.surprisePct, 1, true) : '—'}
                  </td>
                  <td
                    className={`py-1 px-2 text-right num ${
                      r.move1d === null
                        ? 't-text-muted'
                        : r.move1d >= 0
                          ? 'text-[var(--accent-emerald)]'
                          : 'text-[var(--accent-rose)]'
                    }`}
                  >
                    {r.move1d !== null ? fmtPct(r.move1d, 2, true) : '—'}
                  </td>
                  <td className="py-1 px-2 text-right num t-text">
                    {r.absMove1d !== null ? fmtPct(r.absMove1d, 2) : '—'}
                  </td>
                  <td
                    className={`py-1 pl-2 text-right num ${
                      r.drift5d === null
                        ? 't-text-muted'
                        : r.drift5d >= 0
                          ? 'text-[var(--accent-emerald)]'
                          : 'text-[var(--accent-rose)]'
                    }`}
                  >
                    {r.drift5d !== null ? fmtPct(r.drift5d, 2, true) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
};
