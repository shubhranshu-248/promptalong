import { buttonClass, LogoMark } from '@promptalong/ui';
import { Link } from 'react-router';
import { SiteBanner } from './SiteBanner';
import { ThemeToggle } from './ThemeToggle';

const link = 'hidden text-sm font-medium text-text-muted no-underline hover:text-text md:inline';

export function SiteNav() {
  return (
    <>
      <SiteBanner />
      <nav
        aria-label="Main"
        className="mx-auto flex h-[60px] max-w-[1180px] items-center gap-6 px-4 max-md:gap-3 md:h-[72px] md:px-6"
      >
        <Link
          to="/"
          className="flex items-center gap-2.5 font-display text-lg font-bold tracking-[-0.02em] text-text no-underline"
        >
          <LogoMark size={28} dot="var(--c-text)" />
          PromptAlong
        </Link>
        <span className="flex-1" />
        <Link to="/about" className={link}>
          About
        </Link>
        <Link to="/new#join" className={link}>
          Join with code
        </Link>
        <ThemeToggle className="-mx-3 max-md:-mx-1.5" />
        <Link
          to="/new"
          className={`${buttonClass({ variant: 'primary', size: 'sm' })} flex-none rounded-pill px-4 whitespace-nowrap`}
        >
          Start a room
        </Link>
      </nav>
    </>
  );
}
