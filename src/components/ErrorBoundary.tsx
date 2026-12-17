import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** What broke, in the reader's words: "This chart", "The script editor". */
  area: string;
  children: ReactNode;
  /** Changing this clears the error, e.g. a different script or market. */
  resetKey?: unknown;
  onClose?: () => void;
  compact?: boolean;
}

interface State {
  error?: Error;
}

/** Keeps one broken panel from taking the whole workspace down with it. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.area} stopped:`, error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: undefined });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={`crash${this.props.compact ? ' compact' : ''}`} role="alert">
        <p className="crash-title">{this.props.area} stopped working.</p>
        <p className="crash-text">The rest of DollarBars is fine and your data is safe. Try again, and if it keeps happening, close this part.</p>
        <code className="crash-detail">{String(error.message || error).slice(0, 240)}</code>
        <div className="crash-actions">
          <button type="button" className="button" onClick={() => this.setState({ error: undefined })}>Try again</button>
          {this.props.onClose && <button type="button" className="button ghost" onClick={this.props.onClose}>Close</button>}
        </div>
      </div>
    );
  }
}
