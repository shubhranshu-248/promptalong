import { Navigate, type RouteObject } from 'react-router';
import { Landing } from './routes/Landing';
import { Loading } from './components/Loading';
import { NotFound } from './routes/NotFound';
import { loadLegal } from './site/legal';

/** The landing page is eager; every other screen is a lazy chunk. */
export const routes: RouteObject[] = [
  { path: '/', element: <Landing /> },
  {
    path: '/new',
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import('./lobby/LobbyPage')).LobbyPage }),
  },
  {
    path: '/r/:code',
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import('./room/RoomPage')).RoomPage }),
  },
  // the live demo is gone (ADR-013); old links land on the home page (301 on Vercel too)
  { path: '/demo', element: <Navigate to="/" replace /> },
  {
    path: '/about',
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import('./routes/About')).About }),
  },
  ...(['terms', 'privacy', 'acceptable-use'] as const).map((slug) => ({
    path: `/${slug}`,
    HydrateFallback: Loading,
    loader: () => loadLegal(slug),
    lazy: async () => ({ Component: (await import('./routes/Legal')).Legal }),
  })),
  {
    path: '/contact',
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import('./routes/Contact')).Contact }),
  },
  // the admin panel: not linked anywhere, not for search engines; the database decides who gets in
  {
    path: '/pa-control',
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import('./admin/AdminPage')).AdminPage }),
  },
  { path: '*', element: <NotFound /> },
];
