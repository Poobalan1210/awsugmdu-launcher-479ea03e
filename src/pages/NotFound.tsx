import { Link } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Button } from '@/components/ui/button';

const NotFound = () => (
  <div className="min-h-screen flex flex-col">
    <Header />
    <main className="flex-1 container mx-auto flex items-center justify-center px-4 py-16">
      <div className="text-center">
        <p className="mb-2 text-5xl font-bold text-primary">404</p>
        <h1 className="mb-2 text-2xl font-bold">We couldn't find that page</h1>
        <p className="mb-6 text-muted-foreground">The link may be old, or the address may have a typo.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild><Link to="/">Go to the home page</Link></Button>
          <Button asChild variant="outline"><Link to="/meetups">See our events</Link></Button>
        </div>
      </div>
    </main>
    <Footer />
  </div>
);

export default NotFound;
