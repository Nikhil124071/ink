import { Component, type ReactNode } from 'react';

/** Shows a recoverable message instead of a blank page if a screen throws. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="phone-stage">
        <div className="phone" style={{ padding: 22, gap: 14, justifyContent: 'center' }}>
          <h1 className="page-title">Something went wrong</h1>
          <div className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>{this.state.error.message}</div>
          <button type="button" className="btn btn--primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
