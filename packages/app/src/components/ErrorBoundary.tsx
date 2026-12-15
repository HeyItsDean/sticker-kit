import { Component, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** Catches a crash while drawing, so the person sees what failed (and can go on) instead of a black screen. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; onReset?(): void }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown) {
    console.error('Sticker Kit crashed while drawing:', error);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h2>Something went wrong{this.props.label ? ` in ${this.props.label}` : ''}</h2>
        <p className="crash-message">{error.message}</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            this.setState({ error: null });
            this.props.onReset?.();
          }}
        >
          Close
        </button>
        <button type="button" className="button quiet" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
