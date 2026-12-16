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
import type { DollarBar } from '../domain/types';
import {
  anchoredVwap, distanceToSegment, FIB_LEVELS, formatDuration, measure, toolFor,
  type Anchor, type Drawing,
} from '../domain/drawings';
import { formatNotional, formatPrice } from '../domain/format';
import { logicalAt, timeAtLogical } from './chartTypes';
import type { ChartPalette } from './theme';
import { addDrawing, drawings, drawUi, settleDrag, updateDrawing } from '../state/drawings';

const HIT = 7;
const FONT = '11px "IBM Plex Mono", ui-monospace, monospace';

interface Point { x: number; y: number }
interface Hit { id: string; handle?: number }

function alpha(color: string, value: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (!hex) return color;
  const n = parseInt(hex[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${value})`;
}

/**
 * Draws a market's trend lines, boxes, fibs, notes and the rest on one chart, and handles the
 * pointer for them: placing with the active tool, selecting, dragging a point or the whole shape.
 * The chart pans as usual whenever the pointer isn't on a drawing.
 */
export class DrawingsLayer implements ISeriesPrimitive<Time> {
  private chart?: IChartApiBase<Time>;
  private series?: ISeriesApi<SeriesType, Time>;
  private requestUpdate?: () => void;
  private host?: HTMLElement;
  private unsubscribe: Array<() => void> = [];

  private key = '';
  private bars: readonly DollarBar[] = [];
  private palette?: ChartPalette;
  private decimals = 2;
  private draft?: Drawing;
  private draftStart?: Point;
  private drag?: { id: string; handle?: number; start: Anchor; startLogical: number; points: Anchor[]; before: Drawing[]; moved: boolean };
  private vwapCache = new Map<string, { length: number; last: number; values: number[] }>();
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };
    this.view = { zOrder: () => 'top', renderer: () => renderer };
  }

  /* ── state from the pane ── */

  setContext(key: string, bars: readonly DollarBar[], palette: ChartPalette, decimals: number): void {
    if (key !== this.key) this.draft = undefined;
    this.key = key;
    this.bars = bars;
    this.palette = palette;
    this.decimals = decimals;
    this.requestUpdate?.();
  }

  /* ── ISeriesPrimitive ── */

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
    this.host = param.chart.chartElement();
    this.host.addEventListener('pointerdown', this.onDown, true);
    this.host.addEventListener('pointermove', this.onMove, true);
    this.host.addEventListener('pointerup', this.onUp, true);
    this.host.addEventListener('pointercancel', this.onUp, true);
    this.host.addEventListener('pointerleave', this.onLeave);
    this.unsubscribe = [
      drawings.subscribe(() => this.requestUpdate?.()),
      drawUi.subscribe(() => {
        if (!drawUi.get().tool && this.draft) this.cancelDraft();
        this.requestUpdate?.();
      }),
    ];
  }

  detached(): void {
    this.host?.removeEventListener('pointerdown', this.onDown, true);
    this.host?.removeEventListener('pointermove', this.onMove, true);
    this.host?.removeEventListener('pointerup', this.onUp, true);
    this.host?.removeEventListener('pointercancel', this.onUp, true);
    this.host?.removeEventListener('pointerleave', this.onLeave);
    for (const stop of this.unsubscribe) stop();
    this.unsubscribe = [];
    this.chart = undefined;
    this.series = undefined;
    this.requestUpdate = undefined;
    this.host = undefined;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  /* ── coordinates ── */

  private visible(): Drawing[] {
    return drawings.get().items.filter((item) => item.key === this.key && !item.hidden);
  }

  /** Screen x of a fractional candle position; the library only maps whole positions. */
  private xAt(logical: number): number | null {
    if (!this.chart) return null;
    const scale = this.chart.timeScale();
    const whole = Math.floor(logical);
    const left = scale.logicalToCoordinate(whole as Logical);
    if (left === null) return null;
    const fraction = logical - whole;
    if (fraction === 0) return left;
    const right = scale.logicalToCoordinate((whole + 1) as Logical);
    return right === null ? left : left + (right - left) * fraction;
  }

  private x(time: number): number | null {
    if (!this.chart || !this.bars.length) return null;
    return this.xAt(logicalAt(this.bars, time));
  }

  private y(price: number): number | null {
    return this.series?.priceToCoordinate(price) ?? null;
  }

  private screen(anchor: Anchor): Point | null {
    const x = this.x(anchor.time);
    const y = this.y(anchor.price);
    return x === null || y === null ? null : { x, y };
  }

  /** The pointer inside the price pane, or undefined when it's on an axis or another pane. */
  private local(event: PointerEvent): Point | undefined {
    if (!this.chart || !this.host) return undefined;
    const rect = this.host.getBoundingClientRect();
    const size = this.chart.paneSize(0);
    const x = event.clientX - rect.left - this.chart.priceScale('left').width();
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > size.width || y > size.height) return undefined;
    return { x, y };
  }

  private anchorAt(point: Point, snap: boolean): Anchor | undefined {
    if (!this.chart || !this.series || !this.bars.length) return undefined;
    const logical = this.chart.timeScale().coordinateToLogical(point.x);
    const raw = this.series.coordinateToPrice(point.y);
    if (logical === null || raw === null || !Number.isFinite(raw)) return undefined;
    let price: number = raw;
    const index = Math.round(logical);
    const bar = this.bars[index];
    if (snap && bar) {
      // The magnet pulls to the candle's open, high, low or close when the pointer is near one.
      let best = HIT * 2;
      for (const level of [bar.open, bar.high, bar.low, bar.close]) {
        const at = this.y(level);
        if (at === null) continue;
        const distance = Math.abs(at - point.y);
        if (distance < best) {
          best = distance;
          price = level;
        }
      }
    }
    // A snapped point sits in the middle of its candle; a free one keeps its exact spot.
    const time = snap && bar && price !== raw ? timeAtLogical(this.bars, index) : timeAtLogical(this.bars, logical);
    return { time, price };
  }

  /* ── hit testing ── */

  hitAt(point: Point): Hit | undefined {
    const selected = drawUi.get().selected;
    const list = this.visible();
    // The selected drawing's handles win, then anything drawn last.
    const ordered = [...list.filter((item) => item.id === selected), ...list.filter((item) => item.id !== selected).reverse()];
    for (const drawing of ordered) {
      const points = drawing.points.map((anchor) => this.screen(anchor));
      if (drawing.id === selected) {
        for (let handle = 0; handle < points.length; handle += 1) {
          const at = points[handle];
          if (at && Math.hypot(at.x - point.x, at.y - point.y) <= HIT) return { id: drawing.id, handle };
        }
      }
      if (this.near(drawing, points, point)) return { id: drawing.id };
    }
    return undefined;
  }

  private near(drawing: Drawing, points: Array<Point | null>, p: Point): boolean {
    const [a, b] = points;
    const width = this.chart?.paneSize(0).width ?? 0;
    switch (drawing.kind) {
      case 'hline':
        return a !== null && a !== undefined && Math.abs(a.y - p.y) <= HIT;
      case 'vline':
        return a !== null && a !== undefined && Math.abs(a.x - p.x) <= HIT;
      case 'trend':
      case 'ray':
        return !!a && !!b && distanceToSegment(p.x, p.y, a.x, a.y, b.x, b.y, drawing.kind === 'ray') <= HIT;
      case 'rect':
      case 'measure': {
        if (!a || !b) return false;
        const inside = p.x >= Math.min(a.x, b.x) - HIT && p.x <= Math.max(a.x, b.x) + HIT && p.y >= Math.min(a.y, b.y) - HIT && p.y <= Math.max(a.y, b.y) + HIT;
        return inside;
      }
      case 'fib': {
        if (!a || !b) return false;
        const right = a.x === b.x ? width : Math.max(a.x, b.x);
        return p.x >= Math.min(a.x, b.x) - HIT && p.x <= right + HIT && p.y >= Math.min(a.y, b.y) - HIT && p.y <= Math.max(a.y, b.y) + HIT;
      }
      case 'note': {
        if (!a) return false;
        const box = this.noteBox(drawing, a);
        return (p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) || Math.hypot(a.x - p.x, a.y - p.y) <= HIT;
      }
      case 'avwap': {
        if (!a) return false;
        if (Math.hypot(a.x - p.x, a.y - p.y) <= HIT) return true;
        const logical = this.chart?.timeScale().coordinateToLogical(p.x);
        if (logical === null || logical === undefined) return false;
        const value = this.vwap(drawing)[Math.round(logical)];
        const at = Number.isFinite(value) ? this.y(value) : null;
        return at !== null && Math.abs(at - p.y) <= HIT;
      }
      default:
        return false;
    }
  }

  /* ── pointer ── */

  private hold(on: boolean): void {
    this.chart?.applyOptions({ handleScroll: !on, handleScale: !on });
  }

  private finishDraft(): void {
    const draft = this.draft;
    this.draft = undefined;
    this.draftStart = undefined;
    this.hold(false);
    if (!draft) return;
    const created = addDrawing({ key: draft.key, kind: draft.kind, points: draft.points, color: draft.color });
    const ui = drawUi.get();
    drawUi.patch({ selected: created.id, tool: ui.stay ? ui.tool : null });
  }

  private onDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.chart) return;
    const point = this.local(event);
    if (!point) return;
    const ui = drawUi.get();
    if (ui.tool) {
      const anchor = this.anchorAt(point, ui.magnet !== event.altKey);
      if (!anchor) return;
      event.preventDefault();
      event.stopPropagation();
      const spec = toolFor(ui.tool);
      if (this.draft) {
        this.draft = { ...this.draft, points: [this.draft.points[0], anchor] };
        this.finishDraft();
        return;
      }
      if (spec.points === 1) {
        const created = addDrawing({ key: this.key, kind: ui.tool, points: [anchor], color: ui.color, text: ui.tool === 'note' ? '' : undefined });
        drawUi.patch({ selected: created.id, tool: ui.stay && ui.tool !== 'note' ? ui.tool : null });
        return;
      }
      this.draft = { id: 'draft', key: this.key, kind: ui.tool, points: [anchor, anchor], color: ui.color, created: Date.now() };
      this.draftStart = point;
      this.hold(true);
      this.host?.setPointerCapture(event.pointerId);
      this.requestUpdate?.();
      return;
    }
    const hit = this.hitAt(point);
    if (!hit) {
      if (ui.selected) drawUi.patch({ selected: undefined });
      return;
    }
    const drawing = drawings.get().items.find((item) => item.id === hit.id);
    drawUi.patch({ selected: hit.id });
    if (!drawing || drawing.locked) return;
    const start = this.anchorAt(point, false);
    const logical = this.chart.timeScale().coordinateToLogical(point.x);
    if (!start || logical === null) return;
    this.drag = { id: hit.id, handle: hit.handle, start, startLogical: logical, points: drawing.points, before: drawings.get().items, moved: false };
    this.hold(true);
    this.host?.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  };

  private onMove = (event: PointerEvent): void => {
    if (!this.chart || !this.host) return;
    const rect = this.host.getBoundingClientRect();
    const point = { x: event.clientX - rect.left - this.chart.priceScale('left').width(), y: event.clientY - rect.top };
    const ui = drawUi.get();
    if (this.draft) {
      const anchor = this.anchorAt(point, ui.magnet !== event.altKey);
      if (anchor) {
        this.draft = { ...this.draft, points: [this.draft.points[0], anchor] };
        this.requestUpdate?.();
      }
      return;
    }
    if (this.drag) {
      const drag = this.drag;
      if (drag.handle !== undefined) {
        const anchor = this.anchorAt(point, ui.magnet !== event.altKey);
        if (!anchor) return;
        const points = drag.points.map((item, index) => (index === drag.handle ? anchor : item));
        drag.moved = true;
        updateDrawing(drag.id, { points }, true);
        return;
      }
      const logical = this.chart.timeScale().coordinateToLogical(point.x);
      const price = this.series?.coordinateToPrice(point.y);
      if (logical === null || price === null || price === undefined) return;
      const shift = logical - drag.startLogical;
      const rise = price - drag.start.price;
      const points = drag.points.map((item) => ({
        time: timeAtLogical(this.bars, logicalAt(this.bars, item.time) + shift),
        price: item.price + rise,
      }));
      drag.moved = true;
      updateDrawing(drag.id, { points }, true);
      return;
    }
    const inside = this.local(event);
    if (!inside) return;
    if (ui.tool) {
      this.host.style.cursor = 'crosshair';
      return;
    }
    const hit = this.hitAt(inside);
    this.host.style.cursor = hit ? (hit.handle !== undefined ? 'grab' : 'pointer') : '';
  };

  private onUp = (event: PointerEvent): void => {
    if (this.draft && this.draftStart) {
      const point = this.local(event);
      // A real drag places the second point on release; a plain click waits for a second click.
      if (point && Math.hypot(point.x - this.draftStart.x, point.y - this.draftStart.y) > 5) this.finishDraft();
      if (this.host?.hasPointerCapture(event.pointerId)) this.host.releasePointerCapture(event.pointerId);
      return;
    }
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = undefined;
    this.hold(false);
    if (this.host?.hasPointerCapture(event.pointerId)) this.host.releasePointerCapture(event.pointerId);
    if (drag.moved) settleDrag(drag.before);
  };

  private onLeave = (): void => {
    if (this.host && !this.drag && !this.draft) this.host.style.cursor = '';
  };

  /** Drops a half-placed drawing. */
  cancelDraft(): void {
    this.draft = undefined;
    this.draftStart = undefined;
    this.hold(false);
    this.requestUpdate?.();
  }

  /* ── drawing ── */

  private vwap(drawing: Drawing): number[] {
    const last = this.bars.at(-1);
    const cached = this.vwapCache.get(drawing.id);
    const time = drawing.points[0].time;
    if (cached && cached.length === this.bars.length && cached.last === (last?.quoteVolume ?? 0) + time) return cached.values;
    const values = anchoredVwap(this.bars, time);
    this.vwapCache.set(drawing.id, { length: this.bars.length, last: (last?.quoteVolume ?? 0) + time, values });
    return values;
  }

  private noteBox(drawing: Drawing, at: Point) {
    const text = drawing.text?.trim() || 'Note';
    const lines = text.split('\n').slice(0, 6);
    const width = Math.min(260, Math.max(...lines.map((line) => line.length)) * 6.7 + 16);
    const height = lines.length * 15 + 10;
    return { x: at.x + 8, y: at.y - height - 8, w: width, h: height, lines };
  }

  private draw(target: CanvasRenderingTarget2D): void {
    const palette = this.palette;
    if (!palette || !this.chart || !this.series || !this.bars.length) return;
    const selected = drawUi.get().selected;
    const list = this.visible();
    if (this.draft) list.push(this.draft);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      ctx.font = FONT;
      ctx.lineCap = 'round';
      for (const drawing of list) {
        const isSelected = drawing.id === selected || drawing === this.draft;
        this.paint(ctx, drawing, isSelected, mediaSize.width, mediaSize.height, palette);
      }
      ctx.restore();
    });
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, palette: ChartPalette, align: CanvasTextAlign = 'left') {
    const width = ctx.measureText(text).width + 10;
    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    ctx.fillStyle = alpha(palette.background, 0.86);
    ctx.fillRect(left, y - 9, width, 17);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + 5, y);
  }

  private paint(ctx: CanvasRenderingContext2D, drawing: Drawing, selected: boolean, width: number, height: number, palette: ChartPalette) {
    const points = drawing.points.map((anchor) => this.screen(anchor));
    const [a, b] = points;
    if (!a) return;
    const color = drawing.color;
    ctx.strokeStyle = color;
    ctx.lineWidth = selected ? 2 : 1.5;
    ctx.setLineDash([]);
    const price = (value: number) => formatPrice(value, this.decimals);

    switch (drawing.kind) {
      case 'trend':
      case 'ray': {
        if (!b) return;
        let endX = b.x;
        let endY = b.y;
        if (drawing.kind === 'ray' && b.x !== a.x) {
          endX = b.x > a.x ? width : 0;
          endY = a.y + ((b.y - a.y) * (endX - a.x)) / (b.x - a.x);
        }
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        if (drawing.text) this.label(ctx, drawing.text, (a.x + b.x) / 2, (a.y + b.y) / 2 - 12, color, palette, 'center');
        break;
      }
      case 'hline': {
        ctx.beginPath();
        ctx.moveTo(0, a.y);
        ctx.lineTo(width, a.y);
        ctx.stroke();
        this.label(ctx, drawing.text ? `${drawing.text} · ${price(drawing.points[0].price)}` : price(drawing.points[0].price), width - 6, a.y - 11, color, palette, 'right');
        break;
      }
      case 'vline': {
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, 0);
        ctx.lineTo(a.x, height);
        ctx.stroke();
        ctx.setLineDash([]);
        if (drawing.text) this.label(ctx, drawing.text, a.x + 6, 22, color, palette);
        break;
      }
      case 'rect': {
        if (!b) return;
        ctx.fillStyle = alpha(color, 0.1);
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        if (drawing.text) this.label(ctx, drawing.text, Math.min(a.x, b.x) + 4, Math.min(a.y, b.y) + 12, color, palette);
        break;
      }
      case 'fib': {
        if (!b) return;
        const [p0, p1] = drawing.points;
        const left = Math.min(a.x, b.x);
        const right = a.x === b.x ? width : Math.max(a.x, b.x);
        ctx.lineWidth = 1;
        for (const level of FIB_LEVELS) {
          // 0 sits on the second point, 1 on the first: the retracement reads back from the latest swing.
          const value = p1.price + (p0.price - p1.price) * level;
          const y = this.y(value);
          if (y === null) continue;
          ctx.strokeStyle = level === 0.5 || level === 0.618 ? color : alpha(color, 0.55);
          ctx.beginPath();
          ctx.moveTo(left, y);
          ctx.lineTo(right, y);
          ctx.stroke();
          ctx.fillStyle = alpha(color, 0.9);
          ctx.textBaseline = 'bottom';
          ctx.textAlign = 'left';
          ctx.fillText(`${level} (${price(value)})`, left + 4, y - 2);
        }
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = alpha(color, 0.5);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'measure': {
        if (!b) return;
        const stats = measure(this.bars, drawing.points[0], drawing.points[1]);
        const tone = stats.change >= 0 ? palette.up : palette.down;
        ctx.fillStyle = alpha(tone.startsWith('#') ? tone : color, 0.14);
        ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.strokeStyle = tone;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        const sign = stats.change >= 0 ? '+' : '−';
        const lines = [
          `${sign}${price(Math.abs(stats.change))}  ${sign}${Math.abs(stats.percent).toFixed(2)}%`,
          `${stats.candles} candles · ${formatDuration(stats.durationMs)}`,
          `${formatNotional(stats.traded)} traded`,
        ];
        const boxWidth = Math.max(...lines.map((line) => ctx.measureText(line).width)) + 14;
        const boxX = Math.min(Math.max(4, b.x - boxWidth / 2), width - boxWidth - 4);
        const below = b.y >= a.y;
        const boxY = below ? Math.min(height - 54, b.y + 10) : Math.max(4, b.y - 58);
        ctx.fillStyle = alpha(palette.background, 0.92);
        ctx.fillRect(boxX, boxY, boxWidth, 50);
        ctx.strokeStyle = alpha(tone, 0.6);
        ctx.lineWidth = 1;
        ctx.strokeRect(boxX, boxY, boxWidth, 50);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((line, index) => {
          ctx.fillStyle = index === 0 ? tone : palette.text;
          ctx.fillText(line, boxX + 7, boxY + 5 + index * 14);
        });
        break;
      }
      case 'note': {
        const box = this.noteBox(drawing, a);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = alpha(color, 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(box.x, box.y + box.h);
        ctx.stroke();
        ctx.fillStyle = alpha(palette.background, 0.94);
        ctx.fillRect(box.x, box.y, box.w, box.h);
        ctx.strokeStyle = color;
        ctx.strokeRect(box.x, box.y, box.w, box.h);
        ctx.fillStyle = drawing.text?.trim() ? palette.text : alpha(color, 0.8);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        box.lines.forEach((line, index) => ctx.fillText(line, box.x + 8, box.y + 6 + index * 15, box.w - 12));
        break;
      }
      case 'avwap': {
        const values = this.vwap(drawing);
        ctx.beginPath();
        let started = false;
        const range = this.chart?.timeScale().getVisibleLogicalRange();
        const from = Math.max(0, Math.floor(range?.from ?? 0) - 1);
        const to = Math.min(values.length - 1, Math.ceil(range?.to ?? values.length) + 1);
        for (let index = from; index <= to; index += 1) {
          const value = values[index];
          if (!Number.isFinite(value)) continue;
          const x = this.chart?.timeScale().logicalToCoordinate(index as Logical);
          const y = this.y(value);
          if (x === null || x === undefined || y === null) continue;
          if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          started = true;
        }
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 3, 0, Math.PI * 2);
        ctx.fill();
        const last = values.at(-1);
        const lastX = this.chart?.timeScale().logicalToCoordinate((values.length - 1) as Logical);
        const lastY = last !== undefined && Number.isFinite(last) ? this.y(last) : null;
        if (lastX !== null && lastX !== undefined && lastY !== null && last !== undefined) {
          this.label(ctx, `${drawing.text || 'AVWAP'} ${price(last)}`, Math.min(lastX + 8, width - 4), lastY, color, palette, lastX + 120 > width ? 'right' : 'left');
        }
        break;
      }
      default:
        break;
    }

    if (selected) {
      for (const point of points) {
        if (!point) continue;
        ctx.fillStyle = palette.background;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(point.x, point.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }
}
