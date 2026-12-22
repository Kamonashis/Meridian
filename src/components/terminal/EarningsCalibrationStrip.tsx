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
      noPad
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--bg-seam)] border-b border-[var(--border-subtle)]">
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">Implied 1σ Move</div>
          <div className="num font-mono text-[15px] font-medium text-[var(--series-4)] leading-tight mt-0.5">
            {implied1SigmaMovePct !== null ? `±${fmtPct(implied1SigmaMovePct, 1)}` : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">Avg |1d| Realized</div>
          <div className="num font-mono text-[15px] font-medium text-[var(--text-primary)] leading-tight mt-0.5">
            {avgAbsMove1d !== null ? fmtPct(avgAbsMove1d, 1) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">Median |1d| Move</div>
          <div className="num font-mono text-[15px] font-medium text-[var(--text-primary)] leading-tight mt-0.5">
            {medianAbsMove1d !== null ? fmtPct(medianAbsMove1d, 1) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">IV / Realized</div>
          <div
            className={`num font-mono text-[15px] font-medium leading-tight mt-0.5 ${
              impliedOverRealizedRatio === null
                ? 'text-[var(--text-muted)]'
                : impliedOverRealizedRatio >= 1.1
                  ? 'text-[var(--accent-primary)]'
                  : 'text-[var(--pos)]'
            }`}
          >
            {impliedOverRealizedRatio !== null ? `${fmtNum(impliedOverRealizedRatio, 2)}×` : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">5d Drift (+SUE)</div>
          <div
            className={`num font-mono text-[15px] font-medium leading-tight mt-0.5 ${
              avgDrift5dPositiveSurprise === null
                ? 'text-[var(--text-muted)]'
                : avgDrift5dPositiveSurprise >= 0
                  ? 'text-[var(--pos)]'
                  : 'text-[var(--neg)]'
            }`}
          >
            {avgDrift5dPositiveSurprise !== null ? fmtPct(avgDrift5dPositiveSurprise, 2, true) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-panel)] px-3 py-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">5d Drift (−SUE)</div>
          <div
            className={`num font-mono text-[15px] font-medium leading-tight mt-0.5 ${
              avgDrift5dNegativeSurprise === null
                ? 'text-[var(--text-muted)]'
                : avgDrift5dNegativeSurprise >= 0
                  ? 'text-[var(--pos)]'
                  : 'text-[var(--neg)]'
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
              <tr className="h-7 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-[10px] uppercase tracking-[0.05em]">
                <th className="px-3 text-left font-medium">Announce</th>
                <th className="px-2 text-left font-medium">Quarter</th>
                <th className="px-2 text-right font-medium">Surprise</th>
                <th className="px-2 text-right font-medium">1d Move</th>
                <th className="px-2 text-right font-medium">|1d| Move</th>
                <th className="px-3 text-right font-medium">5d Drift</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.quarter}-${r.announcementDate}`} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)] transition-colors">
                  <td className="px-3 text-[var(--text-secondary)] whitespace-nowrap">{r.announcementDate}</td>
                  <td className="px-2 text-[var(--text-muted)] whitespace-nowrap">{r.quarter}</td>
                  <td
                    className={`px-2 text-right num ${
                      r.surprisePct === null
                        ? 'text-[var(--text-muted)]'
                        : r.surprisePct >= 0
                          ? 'text-[var(--pos)]'
                          : 'text-[var(--neg)]'
                    }`}
                  >
                    {r.surprisePct !== null ? fmtPct(r.surprisePct, 1, true) : '—'}
                  </td>
                  <td
                    className={`px-2 text-right num ${
                      r.move1d === null
                        ? 'text-[var(--text-muted)]'
                        : r.move1d >= 0
                          ? 'text-[var(--pos)]'
                          : 'text-[var(--neg)]'
                    }`}
                  >
                    {r.move1d !== null ? fmtPct(r.move1d, 2, true) : '—'}
                  </td>
                  <td className="px-2 text-right num text-[var(--text-primary)]">
                    {r.absMove1d !== null ? fmtPct(r.absMove1d, 2) : '—'}
                  </td>
                  <td
                    className={`px-3 text-right num ${
                      r.drift5d === null
                        ? 'text-[var(--text-muted)]'
                        : r.drift5d >= 0
                          ? 'text-[var(--pos)]'
                          : 'text-[var(--neg)]'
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
