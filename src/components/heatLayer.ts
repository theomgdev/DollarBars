import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type { HeatShade } from '../domain/indicators';

function rgb(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const parts = /rgba?\(([^)]+)\)/i.exec(color)?.[1].split(',').map((part) => Number(part.trim()));
  return parts && parts.length >= 3 ? [parts[0], parts[1], parts[2]] : [150, 145, 135];
}

/**
 * Paints the liquidity map behind the candles: one pixel per candle and price row in a small
 * off-screen image, stretched over the visible candles so neighbouring cells blend smoothly.
 * The last column is carried on to the right edge: today's map, projected forward.
 */
export class HeatLayer implements ISeriesPrimitive<Time> {
  private chart?: IChartApiBase<Time>;
  private series?: ISeriesApi<SeriesType, Time>;
  private requestUpdate?: () => void;
  private image?: HTMLCanvasElement;
  private shade?: HeatShade;
  private color: [number, number, number] = [150, 145, 135];
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => undefined,
      drawBackground: (target) => this.draw(target),
    };
    this.view = { zOrder: () => 'bottom', renderer: () => renderer };
  }

  set(shade: HeatShade, color: string): void {
    this.shade = shade;
    const { grid } = shade;
    if (!grid.columns || typeof document === 'undefined') {
      this.image = undefined;
      this.requestUpdate?.();
      return;
    }
    const canvas = this.image ?? document.createElement('canvas');
    canvas.width = grid.columns;
    canvas.height = grid.rows;
    const context = canvas.getContext('2d');
    if (!context) return;
    const pixels = context.createImageData(grid.columns, grid.rows);
    const [r, g, b] = rgb(color);
    this.color = [r, g, b];
    const top = 255 * Math.min(1, Math.max(0, shade.strength)) * 0.7;
    const scale = grid.scale || 1;
    // The reference each column is drawn against follows its densest price, but lets go of a high
    // slowly, so a band doesn't jump lighter the moment a new pile of money forms elsewhere.
    let reference = 0;
    for (let column = 0; column < grid.columns; column += 1) {
      const base = column * grid.rows;
      let peak = 0;
      for (let row = 0; row < grid.rows; row += 1) peak = Math.max(peak, grid.cells[base + row]);
      reference = Math.max(peak, reference * 0.985);
      if (!reference) continue;
      // How much money the column holds against the window's usual sets how strong it shows.
      const weight = Math.min(1, Math.sqrt(reference / scale));
      for (let row = 0; row < grid.rows; row += 1) {
        const value = Math.min(1, grid.cells[base + row] / reference);
        // A curve keeps the background clean while old, thinner bands stay faintly visible.
        const a = top * weight * Math.pow(value, 1.5);
        const at = ((grid.rows - 1 - row) * grid.columns + column) * 4;
        pixels.data[at] = r;
        pixels.data[at + 1] = g;
        pixels.data[at + 2] = b;
        pixels.data[at + 3] = a;
      }
    }
    context.putImageData(pixels, 0, 0);
    this.image = canvas;
    this.requestUpdate?.();
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.chart = undefined;
    this.series = undefined;
    this.requestUpdate = undefined;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  /**
   * The money at each price for one candle, as bars growing in from the right edge: the map's
   * column read as a profile. Behind the candles, so it never hides price.
   */
  private drawProfile(context: CanvasRenderingContext2D, grid: HeatShade['grid'], column: number, yTop: number, yBottom: number, width: number): void {
    const base = column * grid.rows;
    let peak = 0;
    for (let row = 0; row < grid.rows; row += 1) peak = Math.max(peak, grid.cells[base + row]);
    if (!peak) return;
    const longest = Math.min(96, Math.max(36, width * 0.12));
    const rowHeight = (yBottom - yTop) / grid.rows;
    const [r, g, b] = this.color;
    const strength = Math.min(1, Math.max(0.1, this.shade?.strength ?? 0.6));
    for (let row = 0; row < grid.rows; row += 1) {
      const value = grid.cells[base + row] / peak;
      if (value < 0.04) continue;
      const y = yBottom - (row + 1) * rowHeight;
      // Denser rows are longer and a little stronger, so the walls stand out at a glance.
      context.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.18 + 0.32 * value) * strength})`;
      const length = longest * value;
      context.fillRect(width - length, y, length, Math.max(1, rowHeight - 0.5));
    }
  }

  private draw(target: CanvasRenderingTarget2D): void {
    const image = this.image;
    const grid = this.shade?.grid;
    const chart = this.chart;
    const series = this.series;
    if (!image || !grid || !chart || !series || !grid.columns) return;
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(0, Math.floor(range.from));
    const to = Math.min(grid.columns - 1, Math.ceil(range.to));
    if (to < from) return;
    const left = scale.logicalToCoordinate(from as Logical);
    const next = scale.logicalToCoordinate((from + 1) as Logical);
    const yTop = series.priceToCoordinate(grid.high);
    const yBottom = series.priceToCoordinate(grid.low);
    if (left === null || yTop === null || yBottom === null) return;
    const spacing = next !== null ? next - left : scale.options().barSpacing;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      const x = left - spacing / 2;
      const width = (to - from + 1) * spacing;
      const height = yBottom - yTop;
      context.drawImage(image, from, 0, to - from + 1, grid.rows, x, yTop, width, height);
      // Carry the latest map into the empty space past the last candle.
      const end = x + width;
      if (to === grid.columns - 1 && end < mediaSize.width) {
        context.globalAlpha = 0.75;
        context.drawImage(image, grid.columns - 1, 0, 1, grid.rows, end, yTop, mediaSize.width - end, height);
      }
      context.globalAlpha = 1;
      if (this.shade?.profile) this.drawProfile(context, grid, to, yTop, yBottom, mediaSize.width);
      context.restore();
    });
  }
}
