import { useEffect, useMemo, useRef } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { CHANNELS, fromIst, istDate, istTime, type SocialChannel } from '@/lib/social';
import { channelsFor, STEP_LABELS, suggestPosts, type PlanEvent, type SocialPlan, type SocialPlanPost } from '@/lib/socialPlan';

const isPast = (post: SocialPlanPost) => new Date(post.at) <= new Date();

/** Part of the event form: which posts the agent should write, when, and any instructions. */
export default function SocialPlanFields({ event, value, onChange }: {
  event: PlanEvent;
  value: SocialPlan | null;
  onChange: (plan: SocialPlan | null) => void;
}) {
  const { date, time, type, location, endDate } = event;
  const suggested = useMemo(
    () => suggestPosts({ date, time, type, location, endDate }),
    [date, time, type, location, endDate],
  );
  const usual = suggested.filter((s) => s.usual);
  const usualPosts = () => usual.map(({ step, at, channels }) => ({ step, at, channels }));

  // The posts follow the event when its date, time or kind changes.
  const usualSteps = usual.map((s) => s.step).join();
  const seen = useRef({ suggested, usualSteps, kind: `${type}|${!!location}` });
  useEffect(() => {
    const before = seen.current;
    if (before.suggested === suggested || !suggested.length) return; // unchanged, or a date still being typed
    const kind = `${type}|${!!location}`;
    seen.current = { suggested, usualSteps, kind };
    if (!value) return;
    const done = value.posts.filter(isPast);
    const waiting = value.posts.filter((p) => !isPast(p));
    const startOver = !value.posts.length || (before.kind !== kind && before.usualSteps !== usualSteps);
    const next = startOver
      ? usualPosts()
      : waiting.flatMap((p) => {
        const s = suggested.find((x) => x.step === p.step);
        return s ? [{ ...p, at: s.at }] : [];
      });
    onChange({ ...value, posts: [...done, ...next.filter((p) => !done.some((d) => d.step === p.step))] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested]);

  const setPost = (step: string, post: SocialPlanPost | null) => {
    const others = value!.posts.filter((p) => p.step !== step);
    onChange({ ...value!, posts: post ? [...others, post].sort((a, b) => a.at.localeCompare(b.at)) : others });
  };

  const rows = Object.keys(STEP_LABELS).flatMap((step) => {
    const chosen = value?.posts.find((p) => p.step === step);
    const post = chosen || suggested.find((s) => s.step === step);
    return post ? [{ step, chosen: !!chosen, at: post.at, channels: post.channels }] : [];
  });

  return (
    <div className="space-y-4 border-t pt-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Label htmlFor="social-plan" className="text-lg font-semibold">Social media plan</Label>
          <p className="text-sm text-muted-foreground">
            The agent writes these posts from the details above and puts them in the Social calendar for review. Nothing is posted by itself.
          </p>
        </div>
        <Switch
          id="social-plan" checked={!!value}
          onCheckedChange={(on) => onChange(on ? { posts: usualPosts(), note: '' } : null)}
        />
      </div>

      {value && (rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Set a future event date and time above to see the posting days.</p>
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {rows.map(({ step, chosen, at, channels }) => {
              const past = chosen && isPast({ step, at, channels });
              const set = (change: Partial<SocialPlanPost>) => setPost(step, { step, at, channels, ...change });
              const setTime = (d: string, t: string) => { if (d && t) set({ at: fromIst(d, t) }); };
              return (
                <li key={step} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                  <label className="flex min-w-36 flex-1 items-center gap-2 text-sm font-medium">
                    <Checkbox
                      checked={chosen}
                      onCheckedChange={(on) => setPost(step, on ? { step, at, channels } : null)}
                    />
                    {STEP_LABELS[step]}
                  </label>
                  {chosen && (
                    <>
                      <Input
                        type="date" className="h-8 w-36" aria-label={`${STEP_LABELS[step]} date`}
                        value={istDate(at)} onChange={(e) => setTime(e.target.value, istTime(at))}
                      />
                      <Input
                        type="time" className="h-8 w-28" aria-label={`${STEP_LABELS[step]} time (IST)`}
                        value={istTime(at)} onChange={(e) => setTime(istDate(at), e.target.value)}
                      />
                      <div className="flex w-full flex-wrap gap-1.5 pl-6">
                        {channelsFor(step).map((id: SocialChannel) => {
                          const on = channels.includes(id);
                          return (
                            <button
                              key={id} type="button" aria-pressed={on}
                              disabled={on && channels.length === 1}
                              onClick={() => set({ channels: on ? channels.filter((c) => c !== id) : [...channels, id] })}
                              className={cn(
                                'rounded-full border px-2.5 py-1 text-xs transition-colors',
                                on ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted',
                              )}
                            >
                              {CHANNELS[id].label}
                            </button>
                          );
                        })}
                      </div>
                      {past && <p className="w-full text-xs text-muted-foreground">This time has passed, so no new post will be written for it.</p>}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="space-y-2">
            <Label htmlFor="social-note">Instructions for the agent (optional)</Label>
            <Textarea
              id="social-note" rows={3} maxLength={1000} value={value.note}
              onChange={(e) => onChange({ ...value, note: e.target.value })}
              placeholder="e.g., Entry is free. Ask people to bring a laptop. Focus on students."
            />
            <p className="text-xs text-muted-foreground">
              Used for every post. You can also ask for a rewrite of any single post in the Social calendar. Changing the event date or time resets the days above.
            </p>
          </div>
        </>
      ))}
    </div>
  );
}
