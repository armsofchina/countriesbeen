/**
 * Functional 2D fallback used only when WebGL is unavailable or the 3D view fails.
 * SVG map (Natural Earth projection) with the same colours, selection and markers.
 */
import { useMemo, useRef, useState } from 'react';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import type { CountryFeature } from './GlobeView';
import { GEO_META, DEST_BY_ID } from '../data/reference';
import { TRACK, fillFor, selectedFillFor, statusOf } from '../lib/colors';
import type { TravelRecord } from '../lib/db';

interface Props {
  features: CountryFeature[];
  travel: Record<string, TravelRecord>;
  selectedId: string | null;
  reason: string;
  onSelect: (id: string) => void;
  onTerritory: (gid: string) => void;
}

const W = 960;
const H = 500;

export default function FlatMap({ features, travel, selectedId, reason, onSelect, onTerritory }: Props) {
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const { path, project } = useMemo(() => {
    const projection = geoNaturalEarth1().fitSize([W, H], { type: 'Sphere' });
    return { path: geoPath(projection), project: (c: [number, number]) => projection(c) };
  }, []);
  const shapes = useMemo(() => features.map((f) => ({ gid: f.properties.gid, d: path(f) ?? '' })), [features, path]);

  const zoom = (f: number) => setView((v) => ({ ...v, k: Math.min(12, Math.max(1, v.k * f)) }));

  return (
    <div className="flatmap">
      <p className="fallback-note" role="status">2D map shown: {reason}</p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="World map. Use the country list for full keyboard access."
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
          if (d.moved) setView((v) => ({ ...v, x: d.vx + dx / v.k, y: d.vy + dy / v.k }));
        }}
        onPointerUp={() => { setTimeout(() => { drag.current = null; }, 0); }}
      >
        <rect width={W} height={H} fill={TRACK.ocean} />
        <g transform={`translate(${W / 2} ${H / 2}) scale(${view.k}) translate(${-W / 2 + view.x} ${-H / 2 + view.y})`}>
          {shapes.map((s) => {
            const territory = s.gid.startsWith('t:');
            const fill = s.gid === selectedId ? selectedFillFor(statusOf(travel[s.gid])) : territory ? TRACK.territory : fillFor(statusOf(travel[s.gid]));
            return (
              <path
                key={s.gid}
                d={s.d}
                fill={fill}
                stroke={statusOf(travel[s.gid]) === 'both' ? TRACK.want : TRACK.stroke}
                strokeWidth={0.4 / view.k}
                onClick={() => { if (drag.current?.moved) return; territory ? onTerritory(s.gid) : onSelect(s.gid); }}
              >
                <title>{territory ? GEO_META.territories[s.gid]?.name : DEST_BY_ID.get(s.gid)?.name}</title>
              </path>
            );
          })}
          {/* Brass outline for the selection, drawn on top so neighbours never cover it. */}
          {shapes.filter((s) => s.gid === selectedId).map((s) => (
            <path key={`sel-${s.gid}`} d={s.d} fill="none" stroke={TRACK.selected} strokeWidth={1.4 / view.k} strokeLinejoin="round" pointerEvents="none" />
          ))}
          {Object.entries(GEO_META.destinations).filter(([, m]) => m.marker).map(([id, m]) => {
            const p = project(m.focus);
            if (!p) return null;
            return (
              <circle key={id} cx={p[0]} cy={p[1]} r={4 / view.k} fill={id === selectedId ? TRACK.selected : fillFor(statusOf(travel[id]))}
                stroke={id === selectedId ? TRACK.selected : statusOf(travel[id]) === 'both' ? TRACK.want : '#F5F1E8'} strokeWidth={1 / view.k} onClick={() => onSelect(id)}>
                <title>{DEST_BY_ID.get(id)?.name}</title>
              </circle>
            );
          })}
        </g>
      </svg>
      <div className="globe-controls" role="group" aria-label="Map controls">
        <button type="button" onClick={() => zoom(1.5)} aria-label="Zoom in">+</button>
        <button type="button" onClick={() => zoom(1 / 1.5)} aria-label="Zoom out">−</button>
        <button type="button" className="reset" onClick={() => setView({ k: 1, x: 0, y: 0 })} aria-label="Reset map">Reset</button>
      </div>
    </div>
  );
}
