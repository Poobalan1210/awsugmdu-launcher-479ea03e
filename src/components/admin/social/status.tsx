import { Badge } from '@/components/ui/badge';
import type { SocialStatus } from '@/lib/social';

export const STATUS_STYLES: Record<SocialStatus, { label: string; dot: string; border: string; badge: string }> = {
  draft: { label: 'Draft', dot: 'bg-slate-400', border: 'border-slate-400', badge: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30' },
  in_review: { label: 'In review', dot: 'bg-amber-500', border: 'border-amber-500', badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30' },
  changes_requested: { label: 'Changes requested', dot: 'bg-red-500', border: 'border-red-500', badge: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30' },
  approved: { label: 'Good to go', dot: 'bg-green-500', border: 'border-green-500', badge: 'bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/30' },
  published: { label: 'Posted', dot: 'bg-blue-500', border: 'border-blue-500', badge: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30' },
};

export function StatusBadge({ status }: { status: SocialStatus }) {
  return <Badge variant="outline" className={STATUS_STYLES[status].badge}>{STATUS_STYLES[status].label}</Badge>;
}
