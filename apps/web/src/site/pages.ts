/**
 * The public pages: one place for their titles and descriptions, used by the pages themselves
 * (document title on client-side navigation) and by the build that writes them as static HTML.
 */
export interface PublicPage {
  path: string;
  title: string;
  description: string;
}

export const SITE_NAME = 'PromptAlong';

export const PUBLIC_PAGES = {
  home: {
    path: '/',
    title: 'PromptAlong - Everyone prompts. One answer.',
    description:
      'Write one AI prompt together with live cursors, press Send once, and watch the same answer stream in on every screen. Free, no sign-up, works with free models.',
  },
  about: {
    path: '/about',
    title: 'About PromptAlong - multiplayer prompting for teams',
    description:
      'What PromptAlong is, how it keeps your API key in your browser, the tech behind it and the people who built it.',
  },
  terms: {
    path: '/terms',
    title: 'Terms of Service - PromptAlong',
    description:
      'The agreement for using PromptAlong: who may use it, rooms, AI models, your content.',
  },
  privacy: {
    path: '/privacy',
    title: 'Privacy Policy - PromptAlong',
    description:
      'What PromptAlong stores, why, for how long, and your rights under India’s DPDP Act. Your model keys never reach us.',
  },
  'acceptable-use': {
    path: '/acceptable-use',
    title: 'Acceptable Use Policy - PromptAlong',
    description: 'What is not allowed in PromptAlong rooms, and what we do about it.',
  },
  contact: {
    path: '/contact',
    title: 'Contact and grievances - PromptAlong',
    description:
      'Write to PromptAlong: questions, grievances and requests to delete your data. Grievance Officer: Shubhranshu Sahu.',
  },
} as const satisfies Record<string, PublicPage>;

export type PublicPageKey = keyof typeof PUBLIC_PAGES;
