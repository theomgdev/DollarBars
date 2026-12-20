/** Small line icons, drawn on a 16-unit grid with one stroke weight. */
const PATHS: Record<string, string> = {
  watchlist: 'M3 4h10M3 8h10M3 12h6',
  trade: 'M4 11l3-3 2 2 4-5M10 5h3v3',
  details: 'M5 2v12M11 4v8M3.5 5h3v6h-3zM9.5 6h3v4h-3z',
  news: 'M3 3h8v10H4a1 1 0 0 1-1-1zM11 6h2v6a1 1 0 0 1-2 0M5 6h4M5 9h4',
  alerts: 'M8 2.5a3.5 3.5 0 0 0-3.5 3.5v3L3 11h10l-1.5-2V6A3.5 3.5 0 0 0 8 2.5zM6.5 13a1.5 1.5 0 0 0 3 0',
  screener: 'M2.5 3h11l-4 5v4l-3 1.5V8z',
  compass: 'M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM10.6 5.4L9 9 5.4 10.6 7 7z',
  objects: 'M3 13L13 3M3 3h4M9 13h4',
  close: 'M4 4l8 8M12 4l-8 8',
  plus: 'M8 3v10M3 8h10',
  star: 'M8 2.5l1.7 3.6 3.8.4-2.9 2.6.8 3.8L8 11l-3.4 1.9.8-3.8-2.9-2.6 3.8-.4z',
  grip: 'M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01',
  chevron: 'M5 6l3 3 3-3',
  editor: 'M5.5 5L2.5 8l3 3M10.5 5l3 3-3 3M9 3.5l-2 9',
  tester: 'M2.5 13.5h11M4 11l2.5-3 2 1.5L12 5',
  orders: 'M3 3h10v10H3zM3 6.5h10M6.5 6.5V13',
  journal: 'M4 2.5h8v11H4zM6 5.5h4M6 8h4M6 10.5h2',
  play: 'M5 3.5v9l7.5-4.5z',
  stop: 'M4.5 4.5h7v7h-7z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  stepForward: 'M4 3.5v9l6-4.5zM12 3.5v9',
  stepBack: 'M12 3.5v9L6 8zM4 3.5v9',
  compare: 'M2.5 10.5l3.5-4 3 2.5 4.5-5M2.5 13.5l4-2 3 1 4-3',
  replay: 'M3.5 8a4.5 4.5 0 1 0 1.4-3.3M3.5 2.5v2.7h2.7',
  bell: 'M8 2.5a3.5 3.5 0 0 0-3.5 3.5v3L3 11h10l-1.5-2V6A3.5 3.5 0 0 0 8 2.5zM6.5 13a1.5 1.5 0 0 0 3 0',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2',
  cursor: 'M4 2.5l8 5.5-3.6.6 2 3.9-1.5.8-2-3.9L4 12z',
  trend: 'M3 12.5L13 3.5',
  hline: 'M2 8h12',
  vline: 'M8 2v12',
  ray: 'M3 11.5l10-6M3 11.5h.01',
  rect: 'M3 4.5h10v7H3z',
  fib: 'M2.5 3h11M2.5 6h11M2.5 9h11M2.5 13h11',
  measure: 'M3 13V3M13 13V3M3 8h10M5 6l-2 2 2 2M11 6l2 2-2 2',
  text: 'M4 3.5h8M8 3.5v9',
  magnet: 'M4 3v5a4 4 0 0 0 8 0V3M4 5.5h2.5M9.5 5.5H12',
  layout: 'M2.5 3h11v10h-11zM8 3v10',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3l3.2 3.2',
  avwap: 'M2.5 12.5c2.5-.5 3.5-5.5 6-5.5s3 2 5-3.5M2.5 12.5h.01',
  undo: 'M5.5 4L3 6.5 5.5 9M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7',
  redo: 'M10.5 4L13 6.5 10.5 9M13 6.5H6.5a3.5 3.5 0 0 0 0 7H9',
  pin: 'M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2zM8 9.5v4',
  pencil: 'M3 13l.7-2.8L10.5 3.4l2.1 2.1-6.8 6.8zM9.5 4.4l2.1 2.1',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, title }: { name: IconName; size?: number; title?: string }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
