export type ResolvedTheme = 'ink' | 'paper';

export interface ChartPalette {
  background: string;
  text: string;
  grid: string;
  border: string;
  crosshair: string;
  up: string;
  down: string;
  upBody: string;
  downBody: string;
  duration: string;
  durationBusy: string;
  /** Liquidity Map shading. */
  heat: string;
}

const INK = {
  background: '#141311',
  text: '#9b9384',
  grid: 'rgba(236, 230, 217, 0.045)',
  border: '#2c2a26',
  crosshair: 'rgba(232, 185, 49, 0.55)',
  up: '#5fbf8f',
  down: '#e5583f',
  duration: 'rgba(236, 230, 217, 0.16)',
  durationBusy: 'rgba(232, 185, 49, 0.55)',
  heat: '#8796f2',
  ink: '#ece6d9',
};

const PAPER = {
  background: '#f4efe4',
  text: '#6b6457',
  grid: 'rgba(31, 29, 25, 0.06)',
  border: '#d9d1c1',
  crosshair: 'rgba(31, 29, 25, 0.45)',
  up: '#1f8a5b',
  down: '#c8412b',
  duration: 'rgba(31, 29, 25, 0.16)',
  durationBusy: 'rgba(176, 124, 12, 0.65)',
  heat: '#3446b0',
  ink: '#1f1d19',
};

export function chartPalette(theme: ResolvedTheme, style: 'classic' | 'mono'): ChartPalette {
  const base = theme === 'ink' ? INK : PAPER;
  if (style === 'mono') {
    return { ...base, up: base.ink, down: base.ink, upBody: base.background, downBody: base.ink };
  }
  return { ...base, upBody: base.up, downBody: base.down };
}
