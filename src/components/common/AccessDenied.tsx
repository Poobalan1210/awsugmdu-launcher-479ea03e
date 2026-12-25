import { Link } from 'react-router-dom';
import { Loader2, LogIn, XCircle } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { useAuthLinks } from '@/hooks/useAuthLinks';

/**
 * Full page for someone who cannot open an admin page: a spinner while the
 * session loads, a login button when signed out, otherwise "no access".
 */
export function AccessDenied() {
  const { isLoading, isAuthenticated } = useAuth();
  const links = useAuthLinks();

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 flex items-center justify-center">
        {isLoading ? (
          <div role="status" aria-label="Loading">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : (
          <Card className="glass-card max-w-md">
            <CardContent className="p-8 text-center">
              {isAuthenticated ? (
                <>
                  <XCircle className="h-12 w-12 mx-auto mb-4 text-destructive" aria-hidden="true" />
                  <h1 className="text-xl font-bold mb-2">You don't have access to this page</h1>
                  <p className="text-muted-foreground mb-6">
                    Ask an organiser to give your account the right role.
                  </p>
                  <Button asChild variant="outline"><Link to="/">Go to the home page</Link></Button>
                </>
              ) : (
                <>
                  <LogIn className="h-12 w-12 mx-auto mb-4 text-primary" aria-hidden="true" />
                  <h1 className="text-xl font-bold mb-2">Log in to continue</h1>
                  <p className="text-muted-foreground mb-6">
                    This page is for organisers and the community team.
                  </p>
                  <Button asChild><Link to={links.login}>Log in</Link></Button>
                </>
              )}
            </CardContent>
          </Card>
        )}
      </main>
      <Footer />
    </div>
  );
}
