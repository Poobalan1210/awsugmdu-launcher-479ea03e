import { Button } from '@/components/ui/button';

interface ShowMoreButtonProps {
  shown: number;
  total: number;
  onMore: () => void;
  /** What is being listed, e.g. "events". */
  label: string;
}

/** "Show more events (9 of 47)" under a long list. Nothing once all are shown. */
export function ShowMoreButton({ shown, total, onMore, label }: ShowMoreButtonProps) {
  if (shown >= total) return null;
  return (
    <div className="flex justify-center pt-8">
      <Button variant="outline" onClick={onMore}>
        Show more {label} ({shown} of {total})
      </Button>
    </div>
  );
}
