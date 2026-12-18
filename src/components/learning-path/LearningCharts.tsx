import { useState } from 'react';

export interface Point {
  number: number;
  label: string;
  value: number | null;
  previous?: number | null;
  detail: string;
  select?: () => void;
}

export const masteryLevels = {
  MASTERED: '#16835c', PROFICIENT: '#2563eb', DEVELOPING: '#a16207',
  WEAK: '#b91c1c', NOT_STARTED: '#64748b',
};
export const chartLabel = (value: string) => value.toLowerCase().replaceAll('_', ' ');

export function LineChart({ title, points, previous = false }: { title: string; points: Point[]; previous?: boolean }) {
  const [active, setActive] = useState<number>();
  const [page, setPage] = useState(0);
  const size = 30;
  const pages = Math.ceil(points.length / size);
  const current = Math.min(page, Math.max(0, pages - 1));
  const shown = points.slice(current * size, (current + 1) * size);
  const x = (i: number) => 52 + 520 * i / Math.max(1, shown.length - 1);
  const y = (value: number) => 180 - 1.5 * value;
  const line = (field: 'value' | 'previous') => shown.reduce((path, point, i) => {
    const value = point[field];
    return value == null ? path : `${path}${shown[i - 1]?.[field] == null ? 'M' : 'L'}${x(i)},${y(value)} `;
  }, '');
  const selected = shown.find((point) => point.number === active);
  return <figure className="min-w-0 space-y-2" aria-label={title}>
    <figcaption className="font-medium">{title}</figcaption>
    {shown.length === 0 ? <p>No eligible observations.</p> : <>
      <p className="text-sm">{previous ? 'Blue: current estimate · Grey dashed: previous estimate' : 'Blue: assignment accuracy'}</p>
      <div className="responsive-chart-scroll">
        <svg viewBox="0 0 600 215" className="w-full max-w-4xl" aria-label={title}>
          {[0, 25, 50, 75, 100].map((tick) => <g key={tick}>
            <line x1="48" x2="580" y1={y(tick)} y2={y(tick)} stroke="#cbd5e1" />
            <text x="42" y={y(tick) + 4} textAnchor="end" fontSize="13" fill="currentColor">{tick}%</text>
          </g>)}
          {previous && <path d={line('previous')} fill="none" stroke="#64748b" strokeWidth="2" strokeDasharray="5 4" />}
          <path d={line('value')} fill="none" stroke="#2563eb" strokeWidth="2.5" />
          {shown.map((point, i) => <g key={point.number}>
            {(shown.length < 12 || i % Math.ceil(shown.length / 10) === 0 || i === shown.length - 1) &&
              <text x={x(i)} y="202" textAnchor="middle" fontSize="12" fill="currentColor">{point.number}</text>}
            {point.value != null && <circle cx={x(i)} cy={y(point.value)} r={active === point.number ? 7 : 4} fill="#2563eb" />}
            <circle cx={x(i)} cy={y(point.value ?? 0)} r="10" fill="transparent" tabIndex={0} role="button"
              aria-label={point.detail} onMouseEnter={() => setActive(point.number)} onFocus={() => setActive(point.number)}
              onClick={() => { setActive(point.number); point.select?.(); }}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActive(point.number); point.select?.(); } }} />
          </g>)}
        </svg>
      </div>
      <p className="text-sm">Assignment number</p>
      <p role="status" className="min-h-6 text-sm">{selected?.detail ?? 'Select or focus a point for details.'}</p>
      {pages > 1 && <nav aria-label={`${title} pages`} className="flex gap-4 text-sm">
        <button disabled={current === 0} onClick={() => setPage(current - 1)}>Previous points</button>
        <span>{current + 1} / {pages}</span>
        <button disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Next points</button>
      </nav>}
    </>}
  </figure>;
}

export interface BarItem { key: string; name: string; value: number | null; detail: string; color?: string }

export function PerformanceBars({ title, items }: { title: string; items: BarItem[] }) {
  const [active, setActive] = useState<string>();
  return <figure className="space-y-2" aria-label={title}>
    <figcaption className="font-medium">{title}</figcaption>
    {!items.length && <p>No eligible observations.</p>}
    {items.map((item) => <div key={item.key}>
      <button className="grid w-full grid-cols-[minmax(0,1fr)_minmax(84px,1.3fr)_auto] items-center gap-1 text-left sm:grid-cols-[minmax(8rem,1fr)_2fr_5rem]"
        onMouseEnter={() => setActive(item.key)} onFocus={() => setActive(item.key)} onClick={() => setActive(item.key)}
        aria-label={item.detail}>
        <span>{item.name}</span><span className="h-2 overflow-hidden rounded bg-slate-200">
          <span className="block h-full rounded" style={{ width: `${item.value ?? 0}%`, backgroundColor: item.color ?? '#2563eb' }} />
        </span><span>{item.value == null ? 'Unavailable' : `${item.value}%`}</span>
      </button>
      {active === item.key && <p role="status" className="text-sm text-slate-600">{item.detail}</p>}
    </div>)}
  </figure>;
}

export function MasteryDonut({ counts, onSelect }: {
  counts: Record<string, number>; onSelect: (level: string) => void;
}) {
  const [active, setActive] = useState('');
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  let offset = 0;
  return <figure className="space-y-2" aria-label="Concept mastery distribution">
    <figcaption className="font-medium">Concept mastery distribution</figcaption>
    {total === 0 ? <p>No authorized concepts are available.</p> : <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 120 120" className="w-36" aria-label="Mastery classification donut">
        {Object.entries(masteryLevels).map(([level, color]) => {
          const share = 100 * (counts[level] ?? 0) / total;
          const start = offset;
          offset += share;
          return share > 0 && <circle key={level} cx="60" cy="60" r="45" pathLength="100" fill="none" stroke={color}
            strokeWidth={active === level ? 21 : 16} strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start}
            transform="rotate(-90 60 60)" onMouseEnter={() => setActive(level)} onClick={() => onSelect(level)} />;
        })}
        <text x="60" y="65" textAnchor="middle" fill="currentColor">{total}</text>
      </svg>
      <ul>{Object.entries(masteryLevels).map(([level, color]) => <li key={level}>
        <button className="flex items-center gap-2 text-sm" onMouseEnter={() => setActive(level)}
          onFocus={() => setActive(level)} onClick={() => onSelect(level)}>
          <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
          <span>{chartLabel(level)} · {counts[level] ?? 0} ({(100 * (counts[level] ?? 0) / total).toFixed(1)}%)</span>
        </button>
      </li>)}</ul>
      {active && <p role="status" className="text-sm">{counts[active] ?? 0} of {total} concepts {chartLabel(active)}</p>}
    </div>}
  </figure>;
}
