import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from './router';
import { applyTheme, systemTheme } from './theme';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

describe('landing page', () => {
  it('shows the headline and the main actions', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Everyone prompts.One answer.',
    );
    for (const link of screen.getAllByRole('link', { name: 'Start a room' }))
      expect(link).toHaveAttribute('href', '/new');
    expect(screen.getByRole('link', { name: 'Join with a code' })).toHaveAttribute(
      'href',
      '/new#join',
    );
    // no live demo and no demo model anywhere (ADR-013)
    expect(screen.queryByRole('link', { name: /demo/iu })).toBeNull();
    expect(screen.queryByText(/demo model/iu)).toBeNull();
  });

  it('features, how it works, who it is for, questions and the live numbers', () => {
    renderAt('/');
    expect(screen.getByRole('region', { name: 'What makes it different' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'How a room works' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Questions' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'PromptAlong right now' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(10);
    expect(screen.queryByText(/branch/iu)).toBeNull();
  });

  it('the footer links to the legal pages and the contact page', () => {
    renderAt('/');
    const site = screen.getByRole('navigation', { name: 'Site' });
    for (const [name, href] of [
      ['Terms', '/terms'],
      ['Privacy', '/privacy'],
      ['Acceptable use', '/acceptable-use'],
      ['Contact', '/contact'],
    ] as const) {
      expect(within(site).getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });

  it('the home page keeps the credit line on screen; other pages have it in the footer', async () => {
    renderAt('/');
    const pinned = screen.getByTestId('made-by-pinned');
    expect(pinned).toHaveTextContent('Made with by Shubh and Sidak');
    // the heart takes the text colour (black on light, white on dark)
    expect(pinned).toHaveClass('text-text');
    expect(pinned.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
    expect(screen.getAllByRole('img', { name: 'love' })).toHaveLength(1);
    renderAt('/about');
    expect((await screen.findAllByTestId('made-by')).length).toBeGreaterThan(0);
  });
});

describe('routes', () => {
  it('room link asks for a name first', async () => {
    localStorage.clear();
    renderAt('/r/K7QM2X');
    expect(await screen.findByRole('heading', { name: 'Join the room' })).toBeInTheDocument();
    expect(screen.getByText('Room K7Q-M2X')).toBeInTheDocument();
  });

  it('room route explains a bad code', async () => {
    renderAt('/r/nope');
    expect(
      await screen.findByRole('heading', { name: 'That code does not look right' }),
    ).toBeInTheDocument();
  });

  it('/demo goes home', async () => {
    renderAt('/demo');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Everyone prompts.');
  });

  it('a legal page shows its text with the date it was last updated', async () => {
    globalThis.__PA_LEGAL__ = {
      privacy: {
        slug: 'privacy',
        title: 'Privacy Policy',
        body: '## Who is responsible\n\nRead the [terms](/terms) or write to [us](mailto:a@b.co).',
        version: 2,
        updatedAt: '2026-12-03T10:00:00.000Z',
      },
    };
    renderAt('/privacy');
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Who is responsible' })).toBeVisible();
    expect(screen.getByTestId('legal-updated')).toHaveTextContent('3 December 2026 · version 2');
    // the site's own pages open in the same tab
    expect(screen.getByRole('link', { name: 'terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'terms' })).not.toHaveAttribute('target');
    globalThis.__PA_LEGAL__ = undefined;
  });

  it('the contact page checks the form before sending', async () => {
    renderAt('/contact');
    fireEvent.click(await screen.findByTestId('contact-send'));
    expect(screen.getByRole('alert')).toHaveTextContent('Add your name, an email');
    expect(screen.getByText('Grievance Officer')).toBeVisible();
  });

  it('unknown paths show not found', () => {
    renderAt('/nowhere');
    expect(screen.getByRole('heading', { name: 'This page wandered off' })).toBeInTheDocument();
  });
});

describe('theme', () => {
  it('follows the system preference', () => {
    expect(systemTheme(() => ({ matches: true }))).toBe('dark');
    expect(systemTheme(() => ({ matches: false }))).toBe('light');
  });

  it('applies the theme to the root element', () => {
    const el = document.createElement('html');
    applyTheme('dark', el);
    expect(el.dataset.theme).toBe('dark');
  });
});
