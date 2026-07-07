/**
 * Cloudflare Workers entry — built by `npm run build:workers` and uploaded by
 * Studio's `workers-deploy` step. Exposes fetch / scheduled / queue and the
 * CollectionDO / SessionDO durable objects referenced by wrangler.toml.
 *
 * The handlers below mirror `server/index.ts`. If you only deploy to Workers,
 * you can delete `server/index.ts` and route everything through this entry.
 */

import {
  CollectionDO,
  SessionDO,
  createWorkersApp,
} from 'ugly-app/server/adapter/workers';
import type { RequestHandlers } from 'ugly-app';
import { type TypedPushSendInput } from 'ugly-app';
import type { WorkerHandlers } from 'ugly-app/shared';

import { messages, requests } from '../shared/api';
import { collections } from '../shared/collections';
import { cronTasks } from '../shared/cron';
import { pages } from '../shared/pages';

// Request handlers run inside the Worker for `fetch` requests. Keep these in
// sync with `server/index.ts` — a handler registered only on the Node entry is
// "not registered" on the deployed Worker. (`app` is referenced inside the async
// body, resolved at request time after `app` below is assigned.)
const requestHandlers: Partial<RequestHandlers<typeof requests>> = {
  sendPush: async (_userId, { targetUserId, title, body, page, query, imageUrl }): Promise<{ sent: boolean }> => {
    try {
      const result = await app.pushSend({
        targetUserId, title, body, page, query: query ?? {},
        ...(imageUrl ? { imageUrl } : {}),
      } as TypedPushSendInput<typeof pages, keyof typeof pages>);
      return { sent: result.sent };
    } catch (e) {
      console.error(e);
      return { sent: false };
    }
  },
};

// Cron handlers run on Cloudflare Cron Triggers (matches shared/cron.ts).
const cronHandlers: WorkerHandlers<typeof cronTasks> = {
  // eslint-disable-next-line @typescript-eslint/require-await
  dailyCleanup: async () => {
    // Implement in your Worker: e.g. prune old rows via Hyperdrive or D1.
  },
};

// The registry MUST carry `pages` — `createWorkersApp` reads its route table
// from `registry.pages` (there is no Workers `configurator.setPages`).
const app = createWorkersApp(
  { requests, messages, pages },
  requestHandlers,
  collections,
  (cfg) => {
    cfg.setWorkers(cronTasks, cronHandlers);
  },
);
void app;

export default app;
export { CollectionDO, SessionDO };
