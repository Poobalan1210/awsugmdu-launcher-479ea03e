import { Link } from 'react-router-dom';
import { Github, Instagram, Linkedin, Youtube } from 'lucide-react';
import logo from '@/assets/logo.png';
export function Footer() {
  return <footer className="border-t border-border bg-card">
    <div className="container mx-auto px-4 py-12">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
        {/* Brand */}
        <div className="col-span-1 md:col-span-2">
          <Link to="/" className="flex items-center gap-3 mb-4">
            <img src={logo} alt="AWS User Group" className="h-12 w-auto" />

          </Link>
          <p className="text-muted-foreground text-sm max-w-md">
            Building a community of cloud enthusiasts, sharing knowledge, and helping each other grow in the AWS ecosystem.
          </p>
          <div className="flex gap-4 mt-6">
            <a
              href="https://www.instagram.com/awsugmdu/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="AWS User Group Madurai on Instagram"
              className="text-muted-foreground hover:text-primary transition-colors"
            >
              <Instagram className="h-5 w-5" />
            </a>
            <a
              href="https://www.linkedin.com/in/awsugmdu/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="AWS User Group Madurai on LinkedIn"
              className="text-muted-foreground hover:text-primary transition-colors"
            >
              <Linkedin className="h-5 w-5" />
            </a>
            <a
              href="https://www.youtube.com/@awsugmdu"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="AWS User Group Madurai on YouTube"
              className="text-muted-foreground hover:text-primary transition-colors"
            >
              <Youtube className="h-5 w-5" />
            </a>
            <a
              href="https://github.com/awsugmdu"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="AWS User Group Madurai on GitHub"
              className="text-muted-foreground hover:text-primary transition-colors"
            >
              <Github className="h-5 w-5" />
            </a>
          </div>
        </div>

        {/* Initiatives */}
        <div>
          <h3 className="font-semibold mb-4">Initiatives</h3>
          <ul className="space-y-2">
            <li>
              <Link to="/skill-sprint" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Builders Skill Sprint
              </Link>
            </li>
            <li>
              <Link to="/hackathons" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Hackathons
              </Link>
            </li>
            <li>
              <Link to="/college-champs" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                College Champs
              </Link>
            </li>
            <li>
              <Link to="/cloud-clubs" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Cloud Clubs
              </Link>
            </li>
            <li>
              <Link to="/circles" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Circles
              </Link>
            </li>
            <li>
              <Link to="/community-spotlight" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Community Spotlight
              </Link>
            </li>
            <li>
              <Link to="/kironomics" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Kironomics
              </Link>
            </li>
            <li>
              <Link to="/store" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Store
              </Link>
            </li>
          </ul>
        </div>

        {/* Links */}
        <div>
          <h3 className="font-semibold mb-4">Quick Links</h3>
          <ul className="space-y-2">
            <li>
              <Link to="/about" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                About Us
              </Link>
            </li>
            <li>
              <Link to="/achievements" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Achievements
              </Link>
            </li>
            <li>
              <Link to="/leaderboard" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Leaderboard
              </Link>
            </li>
            <li>
              <Link to="/meetups" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Events
              </Link>
            </li>
            <li>
              <Link to="/contact" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Contact
              </Link>
            </li>
            <li>
              <Link to="/speaker-code-of-conduct" className="text-sm text-muted-foreground hover:text-primary transition-colors">
                Speaker Code of Conduct
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-border mt-8 pt-8 text-center text-sm text-muted-foreground">
        <p>© {new Date().getFullYear()} AWS User Group Madurai. All rights reserved.</p>
      </div>
    </div>
  </footer>;
}