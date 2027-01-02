import { Bug, CalendarDays, ExternalLink, GraduationCap, Linkedin, Mail, type LucideIcon } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { BUG_REPORT_URL, CONTACT_EMAIL, MEETUP_GROUP_URL } from '@/data/contact';

interface Topic { title: string; body: string; subject: string; message: string }

// Opened from the "Register Your College" buttons as /contact?topic=...
const TOPICS: Record<string, Topic> = {
  'college-champs': {
    title: 'Register your college for College Champs',
    body: 'Email us these details and an organiser will set your college up.',
    subject: 'Register our college for College Champs',
    message: 'College name:\nCity:\nYour name:\nYour role (student or faculty):\nPhone number:\n',
  },
  'cloud-clubs': {
    title: 'Start a Cloud Club at your college',
    body: 'Email us these details and an organiser will help you start.',
    subject: 'Start a Cloud Club at our college',
    message: 'College name:\nCity:\nYour name:\nYour role (student or faculty):\nPhone number:\n',
  },
};

const mailto = (subject?: string, body?: string) => {
  const query = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`]
    .filter(Boolean).join('&');
  return `mailto:${CONTACT_EMAIL}${query ? `?${query}` : ''}`;
};

const CHANNELS: { icon: LucideIcon; title: string; body: string; label: string; href: string }[] = [
  { icon: Mail, title: 'Email', body: 'Questions, speaking, sponsoring or partnering.', label: CONTACT_EMAIL, href: mailto() },
  { icon: CalendarDays, title: 'Meetup', body: 'Join the group to hear about new events.', label: 'Open our Meetup group', href: MEETUP_GROUP_URL },
  { icon: Linkedin, title: 'LinkedIn', body: 'News, photos and announcements.', label: 'Follow us on LinkedIn', href: 'https://www.linkedin.com/in/awsugmdu/' },
  { icon: Bug, title: 'Report a bug', body: "Something on this site isn't working?", label: 'Open the bug form', href: BUG_REPORT_URL },
];

export default function Contact() {
  const [params] = useSearchParams();
  const topic = TOPICS[params.get('topic') ?? ''];

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto max-w-4xl px-4 py-12">
        <h1 className="mb-2 text-3xl font-bold md:text-4xl">Contact us</h1>
        <p className="mb-8 text-muted-foreground">AWS User Group Madurai is run by volunteers.</p>

        {topic && (
          <Card className="glass-card mb-8 border-primary/40">
            <CardContent className="p-6">
              <div className="mb-2 flex items-center gap-2">
                <GraduationCap className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <h2 className="text-lg font-semibold">{topic.title}</h2>
              </div>
              <p className="mb-3 text-sm text-muted-foreground">{topic.body}</p>
              <ul className="mb-5 list-disc pl-5 text-sm text-muted-foreground">
                {topic.message.trim().split('\n').map((line) => <li key={line}>{line.replace(/:$/, '')}</li>)}
              </ul>
              <Button asChild><a href={mailto(topic.subject, topic.message)}>Write the email</a></Button>
              <p className="mt-3 text-xs text-muted-foreground">Or write to {CONTACT_EMAIL} yourself.</p>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {CHANNELS.map(({ icon: Icon, title, body, label, href }) => {
            const external = !href.startsWith('mailto:');
            return (
              <Card key={title} className="glass-card">
                <CardContent className="p-6">
                  <Icon className="mb-3 h-6 w-6 text-primary" aria-hidden="true" />
                  <h2 className="font-semibold">{title}</h2>
                  <p className="mb-3 text-sm text-muted-foreground">{body}</p>
                  <a
                    href={href}
                    {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                    className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                  >
                    {label}
                    {external && <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
                  </a>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </main>
      <Footer />
    </div>
  );
}
