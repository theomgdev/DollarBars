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
}

const INK = {
  background: '#141311',
  text: '#9b9384',
  grid: 'rgba(236, 230, 217, 0.045)',
  border: '#2c2a26',
  crosshair: 'rgba(255, 122, 71, 0.55)',
  up: '#5fbf8f',
  down: '#e5583f',
  duration: 'rgba(236, 230, 217, 0.16)',
  durationBusy: 'rgba(255, 122, 71, 0.55)',
  ink: '#ece6d9',
};

const PAPER = {
  background: '#f8f7f2',
  text: '#575650',
  grid: 'rgba(31, 29, 25, 0.06)',
  border: '#d1d0c8',
  crosshair: 'rgba(31, 29, 25, 0.45)',
  up: '#1f8a5b',
  down: '#c8412b',
  duration: 'rgba(31, 29, 25, 0.16)',
  durationBusy: 'rgba(186, 54, 8, 0.65)',
  ink: '#1f1d19',
};

export function chartPalette(theme: ResolvedTheme, style: 'classic' | 'mono'): ChartPalette {
  const base = theme === 'ink' ? INK : PAPER;
  if (style === 'mono') {
    return { ...base, up: base.ink, down: base.ink, upBody: base.background, downBody: base.ink };
  }
  return { ...base, upBody: base.up, downBody: base.down };
}
