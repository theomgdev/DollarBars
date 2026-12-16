import { DRAWING_COLORS, type Drawing, type DrawingKind } from '../domain/drawings';
import { createStore, persistentStore, uid } from './store';

interface DrawingsState {
  items: Drawing[];
}

const KEY = 'dollarbars:drawings:v1';

function sanitize(state: DrawingsState): DrawingsState {
  const items = Array.isArray(state.items) ? state.items : [];
  return {
    items: items.filter((item) => item && typeof item.id === 'string' && typeof item.key === 'string' && Array.isArray(item.points)
      && item.points.every((point) => Number.isFinite(point?.time) && Number.isFinite(point?.price))),
  };
}

export const drawings = persistentStore<DrawingsState>(KEY, { items: [] }, sanitize);

window.addEventListener('storage', (event) => {
  if (event.key !== KEY || !event.newValue) return;
  try {
    drawings.set(sanitize(JSON.parse(event.newValue)));
  } catch {
    // ignore a broken copy
  }
});

/** What the drawing toolbar is doing right now. Not saved: a reload starts with the pointer. */
export interface DrawUi {
  tool: DrawingKind | null;
  selected?: string;
  /** Snap to the nearest open, high, low or close. */
  magnet: boolean;
  color: string;
  /** Keep the tool after placing one drawing. */
  stay: boolean;
}

export const drawUi = createStore<DrawUi>({ tool: null, magnet: true, color: DRAWING_COLORS[0], stay: false });

const past: Drawing[][] = [];
const future: Drawing[][] = [];

function commit(next: Drawing[]): void {
  past.push(drawings.get().items);
  if (past.length > 80) past.shift();
  future.length = 0;
  drawings.set({ items: next });
}

export function addDrawing(draft: Omit<Drawing, 'id' | 'created'>): Drawing {
  const drawing: Drawing = { ...draft, id: uid('drw'), created: Date.now() };
  commit([...drawings.get().items, drawing]);
  return drawing;
}

/** `transient` changes (a point being dragged) skip the undo history; the drop records it. */
export function updateDrawing(id: string, patch: Partial<Drawing>, transient = false): void {
  const next = drawings.get().items.map((item) => (item.id === id ? { ...item, ...patch } : item));
  if (transient) drawings.set({ items: next });
  else commit(next);
}

/** Records a finished drag: `before` is how the list looked when it started. */
export function settleDrag(before: Drawing[]): void {
  past.push(before);
  if (past.length > 80) past.shift();
  future.length = 0;
}

export function removeDrawing(id: string): void {
  commit(drawings.get().items.filter((item) => item.id !== id));
  if (drawUi.get().selected === id) drawUi.patch({ selected: undefined });
}

export function removeAllFor(key: string): void {
  commit(drawings.get().items.filter((item) => item.key !== key));
  drawUi.patch({ selected: undefined });
}

export function undoDrawing(): boolean {
  const previous = past.pop();
  if (!previous) return false;
  future.push(drawings.get().items);
  drawings.set({ items: previous });
  return true;
}

export function redoDrawing(): boolean {
  const next = future.pop();
  if (!next) return false;
  past.push(drawings.get().items);
  drawings.set({ items: next });
  return true;
}

export function chooseTool(tool: DrawingKind | null): void {
  drawUi.patch({ tool, selected: tool ? undefined : drawUi.get().selected });
}
