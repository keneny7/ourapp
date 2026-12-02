import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] bg-[#09090B] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-[#121216] border border-white/[0.1] p-6 space-y-4">
            <h1 className="font-display text-xl font-bold">Something went wrong</h1>
            <p className="text-xs text-zinc-400 break-words font-mono">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-xl bg-[#E11D48] text-white text-sm font-semibold cursor-pointer"
            >
              Reload Tmovies
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
