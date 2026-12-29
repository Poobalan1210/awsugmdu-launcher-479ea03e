import { BellRing, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { MEETUP_GROUP_URL } from '@/data/contact';

/** Shown where upcoming events would be when none are scheduled. */
export function NextEventNotice({
  className,
  title = "Our next event isn't announced yet",
}: { className?: string; title?: string }) {
  return (
    <Card className={`glass-card border-primary/30 ${className ?? ''}`}>
      <CardContent className="flex flex-col items-center justify-between gap-4 p-6 text-center sm:flex-row sm:text-left">
        <div className="flex flex-col items-center gap-3 sm:flex-row">
          <BellRing className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="font-semibold">{title}</p>
            <p className="text-sm text-muted-foreground">Join our Meetup group and you'll hear about it first.</p>
          </div>
        </div>
        <Button asChild className="shrink-0">
          <a href={MEETUP_GROUP_URL} target="_blank" rel="noopener noreferrer">
            Join on Meetup
            <ExternalLink className="ml-2 h-4 w-4" aria-hidden="true" />
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}
