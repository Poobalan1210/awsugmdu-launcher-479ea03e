import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';

class Boundary extends Component<{ path: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(before: { path: string }) {
    // Going to another page, with the back button for example, tries again.
    if (this.state.failed && before.path !== this.props.path) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    // No header or footer: one of them may be what failed.
    return (
      <main role="alert" className="flex min-h-screen items-center justify-center px-4 py-16 text-center">
        <div>
          <h1 className="mb-2 text-2xl font-bold">This page didn't load properly</h1>
          <p className="mb-6 text-muted-foreground">Please try again. If it keeps happening, let the organisers know.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={() => window.location.reload()}>Try again</Button>
            <Button asChild variant="outline"><a href="/">Go to the home page</a></Button>
          </div>
        </div>
      </main>
    );
  }
}

/** Shows a message in place of a blank screen when a page fails. */
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  return <Boundary path={useLocation().pathname}>{children}</Boundary>;
}
