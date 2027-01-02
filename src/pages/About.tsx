import { Link } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { milestones } from '@/data/achievements';

const WHAT_WE_DO = [
  { title: 'Meetups', body: 'In-person and online sessions on AWS, from first steps to deep dives.', path: '/meetups' },
  { title: 'Builders Skill Sprint', body: 'Themed hands-on challenges where you build something and earn points.', path: '/skill-sprint' },
  { title: 'Circles', body: 'Channels for learning a topic together, with curated AWS updates.', path: '/circles' },
  { title: 'College programs', body: 'College Champs and Cloud Clubs bring cloud skills to campuses.', path: '/college-champs' },
];

export default function About() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto max-w-4xl px-4 py-12">
        <h1 className="mb-4 text-3xl font-bold md:text-4xl">About AWS User Group Madurai</h1>
        <p className="mb-8 max-w-2xl text-lg text-muted-foreground">
          We're a community of cloud enthusiasts, developers and architects who share what we know
          and help each other grow in the AWS ecosystem.
        </p>

        <div className="mb-12 grid grid-cols-2 gap-4 md:grid-cols-4">
          {milestones.map(({ id, value, label, icon: Icon }) => (
            <Card key={id} className="glass-card">
              <CardContent className="p-4 text-center">
                <Icon className="mx-auto mb-2 h-6 w-6 text-primary" aria-hidden="true" />
                <p className="text-2xl font-bold">{value}</p>
                <p className="text-sm text-muted-foreground">{label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <h2 className="mb-4 text-2xl font-bold">What we do</h2>
        <div className="mb-12 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {WHAT_WE_DO.map(({ title, body, path }) => (
            <Link key={path} to={path} className="group">
              <Card className="glass-card h-full transition-colors group-hover:border-primary/50">
                <CardContent className="p-6">
                  <h3 className="mb-1 font-semibold group-hover:text-primary">{title}</h3>
                  <p className="text-sm text-muted-foreground">{body}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <Button asChild><Link to="/meetups">See our events</Link></Button>
          <Button asChild variant="outline"><Link to="/contact">Contact us</Link></Button>
        </div>
      </main>
      <Footer />
    </div>
  );
}
