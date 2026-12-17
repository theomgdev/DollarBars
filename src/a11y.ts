/**
 * Arrow keys for every radio group and tab list in the app, as screen-reader and keyboard users
 * expect: Left/Up and Right/Down move to the neighbour and choose it, Home and End jump to the ends.
 */
const KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

export function installArrowKeys(root: Document = document): void {
  root.addEventListener('keydown', (event) => {
    if (!KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const item = (event.target as HTMLElement | null)?.closest<HTMLElement>('[role="radio"], [role="tab"]');
    if (!item) return;
    const group = item.closest<HTMLElement>(item.getAttribute('role') === 'radio' ? '[role="radiogroup"]' : '[role="tablist"]');
    if (!group) return;
    const items = [...group.querySelectorAll<HTMLElement>(item.getAttribute('role') === 'radio' ? '[role="radio"]' : '[role="tab"]')]
      .filter((element) => !element.hasAttribute('disabled') && element.closest('[role="radiogroup"], [role="tablist"]') === group);
    const at = items.indexOf(item);
    if (at < 0 || items.length < 2) return;
    let next = at;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
    else next = (at + 1) % items.length;
    event.preventDefault();
    // The chart's own arrow keys (replay steps) shouldn't also run.
    event.stopPropagation();
    items[next].focus();
    items[next].click();
  }, true);
}
