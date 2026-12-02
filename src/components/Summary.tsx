import { summarize, useStore } from '../state/store';
import { TRACK } from '../lib/colors';

export function SummaryBar() {
  const travel = useStore((s) => s.travel);
  const s = summarize(travel);
  return (
    <div className="summary" aria-label="Travel summary">
      <span><b>Visited:</b> {s.visited} / {s.total}</span>
      <span><b>Want to visit:</b> {s.want}</span>
      <span><b>{s.percent.toFixed(1)}%</b> visited</span>
      <div className="progress" aria-hidden="true"><div style={{ width: `${s.percent}%` }} /></div>
    </div>
  );
}

export function Legend({ showDisputed }: { showDisputed: boolean }) {
  return (
    <details className="legend">
      <summary>Legend</summary>
      <ul>
        <li><i style={{ background: TRACK.unvisited }} /> Not visited</li>
        <li><i style={{ background: TRACK.visited }} /> Visited</li>
        <li><i style={{ background: TRACK.want }} /> Want to visit</li>
        <li><i style={{ background: TRACK.visited, boxShadow: `0 0 0 3px ${TRACK.want}` }} /> Visited · want to return</li>
        <li><i style={{ background: TRACK.selected }} /> Selected</li>
        <li><i style={{ background: TRACK.territory }} /> Not one of the 197 (territory)</li>
        {showDisputed && <li><i className="dash" style={{ borderColor: TRACK.disputed }} /> Disputed area boundary</li>}
        <li><i className="dot" /> Marker: small country (tap to select)</li>
      </ul>
    </details>
  );
}
