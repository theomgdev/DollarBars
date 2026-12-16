import { useStore } from '../state/store';
import { toasts } from '../state/paper';

/** Short notices in the corner: fills, refusals. */
export function Toasts() {
  const list = useStore(toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((toast) => <div key={toast.id} className={`toast ${toast.tone}`}>{toast.text}</div>)}
    </div>
  );
}
