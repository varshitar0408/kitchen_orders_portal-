import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function formatReadableError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string };
    if (parsed?.error) {
      if (/permission|insufficient/i.test(parsed.error)) {
        return 'Permission denied while syncing with Firestore. Please make sure you are signed in with the authorized Google account.';
      }
      if (/quota/i.test(parsed.error)) {
        return 'Daily Firestore free-tier quota exceeded. Quota resets automatically after midnight Pacific.';
      }
      return parsed.error;
    }
  } catch {
    // Plain string error
  }
  return raw || 'An unexpected error occurred while loading Flourish Kitchen.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: formatReadableError(error.message),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application error caught by ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 text-center flex flex-col items-center gap-4">
            <div className="w-12 h-12 rounded-full bg-error-container text-on-error-container flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="font-display text-xl font-bold text-on-surface">
              Something needs attention
            </h1>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reload Page</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
