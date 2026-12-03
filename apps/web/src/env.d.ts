/// <reference types="vite/client" />

/** true only in builds for automated tests: the scripted test model is available (ADR-013) */
declare const __TEST_MODEL__: boolean;

/** the public address of the site (canonical and link-preview URLs), e.g. https://promptalong.vercel.app */
declare const __SITE_URL__: string;
