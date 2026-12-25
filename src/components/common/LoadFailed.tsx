import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/** Shown in place of a list that could not be loaded. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Card className="glass-card" role="alert">
      <CardContent className="p-8 text-center">
        <p className="mb-4 text-muted-foreground">{what} couldn't be loaded.</p>
        <Button variant="outline" onClick={onRetry}>Try again</Button>
      </CardContent>
    </Card>
  );
}
