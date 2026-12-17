/**
 * One open tab runs the engines that act (paper fills, paper bots, alerts), so two tabs never
 * fill the same order or fire the same alert twice. The others follow through shared storage.
 * When the leading tab closes, the next one takes over.
 */
const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
let leading = !locks;
const waiting: Array<() => void> = [];

if (locks) {
  void locks.request('dollarbars:engines', () => {
    leading = true;
    for (const fn of waiting.splice(0)) fn();
    // Held for as long as this tab lives.
    return new Promise<void>(() => {});
  }).catch(() => {
    leading = true;
  });
}

export function isLeader(): boolean {
  return leading;
}

/** Runs `fn` now if this tab leads, or when it starts leading. */
export function whenLeader(fn: () => void): void {
  if (leading) fn();
  else waiting.push(fn);
}
