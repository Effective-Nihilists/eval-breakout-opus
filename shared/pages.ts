import { definePage, definePages } from 'ugly-app/shared';

// ─── Pages ────────────────────────────────────────────────────────────────────
// Every route your app supports. Each key is a URL path segment; the matching
// component is wired in client/allPages.ts.
//   definePage<Params>(options)  – Params types the URL params (path + query)
export const pages = definePages({
  '': definePage<{}>({ auth: false }),
  'test/todo': definePage<{}>({ auth: true }),
  'auth-demo': definePage<{}>({ auth: false }),
  'user/:userId': definePage<{ userId: string }>(),
  'search': definePage<{ q?: string }>({ auth: false }),
  'test': definePage<{}>({ auth: false }),
  'test/ai': definePage<{}>({ auth: true }),
  'test/ui': definePage<{}>({ auth: false }),
  'test/scroll': definePage<{}>({ auth: false }),
  'test/search': definePage<{}>({ auth: true }),
  'test/audio': definePage<{}>({ auth: true }),
  'test/upload': definePage<{}>({ auth: true }),
  'test/email': definePage<{}>({ auth: true }),
  'test/push': definePage<{}>({ auth: true }),
  'test/three': definePage<{}>({ auth: false }),
  'test/video-room': definePage<{}>({ auth: true }),
  'test/errors': definePage<{}>({ auth: true }),
  'test/worker': definePage<{}>({ auth: true }),
  'test/strings': definePage<{}>({ auth: false }),
  'test/safe-area': definePage<{}>({ auth: false }),
  'test/inspect-fixture': definePage<{
    simulate?: 'cls' | 'overlap' | 'safearea' | 'keyboard' | 'jank' | 'popup';
  }>({ auth: false }),
  'test/inspect-fixture-other': definePage<{}>({ auth: false }),
});

// Keep `definePage` referenced for scaffolds with only the home route.
export type _DefinePage = typeof definePage;
export type AppPages = typeof pages;
