import { Component, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

export interface DocumentErrorBoundaryProps {
  documentTitle?: string;
  onCloseTab?: () => void;
  children: ReactNode;
}

interface DocumentErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates unexpected rendering failures inside an active Document tab so a single
 * corrupt or malformed Document never crashes the application shell or blocks access
 * to unrelated Documents in the Vault.
 */
export class DocumentErrorBoundary extends Component<
  DocumentErrorBoundaryProps,
  DocumentErrorBoundaryState
> {
  override state: DocumentErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): DocumentErrorBoundaryState {
    return { error };
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error) {
      const title = this.props.documentTitle ?? "this Document";
      return (
        <div className="surface-placeholder document-error-recovery" role="alert">
          <AlertTriangle size={28} aria-hidden="true" />
          <h2>Unable to display {title}</h2>
          <p>
            The Document encountered an unexpected rendering error ({this.state.error.message}).
            Other Documents in your Vault remain unaffected.
          </p>
          <div className="document-error-recovery-actions">
            <button type="button" className="vault-mini-button" onClick={this.handleRetry}>
              Retry
            </button>
            {this.props.onCloseTab && (
              <button type="button" className="vault-mini-button" onClick={this.props.onCloseTab}>
                Close Tab
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
