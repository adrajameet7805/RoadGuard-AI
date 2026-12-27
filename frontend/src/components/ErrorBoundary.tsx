import { Component, type ErrorInfo, type ReactNode } from "react";
import { RotateCw, ShieldAlert } from "lucide-react";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/** Global crash boundary preventing blank screens and never leaking stack traces to the UI. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Log concise error name only during development without exposing details in rendered DOM.
    if (import.meta.env.DEV) {
      console.error("RoadGuard UI boundary caught:", error.name, info.componentStack);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[60vh] items-center justify-center p-6">
          <Card className="max-w-md text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-danger/15">
              <ShieldAlert className="size-6 text-danger-text" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-fg">Something went wrong</h1>
            <p className="mt-2 text-sm text-fg-2">
              An unexpected interface error occurred. Your database and backend detection jobs were not affected.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  this.setState({ hasError: false });
                  if (typeof window !== "undefined") window.location.assign("/dashboard");
                }}
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                Return to Overview
              </Button>
            </div>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}
