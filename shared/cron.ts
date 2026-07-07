import { defineWorker, defineWorkers } from 'ugly-app/shared';

// Scheduled background tasks. Each worker has a cron schedule; server/index.ts
// provides its handler. Add tasks here, e.g.:
//   nightly: defineWorker({ schedule: '0 3 * * *', description: '…' }),
export const cronTasks = defineWorkers({
  dailyCleanup: defineWorker({
    schedule: '0 3 * * *', // 3 AM UTC daily
    description: 'Delete completed todos older than 30 days',
  }),
});

// Keep `defineWorker` referenced for scaffolds that start with no workers.
export type _DefineWorker = typeof defineWorker;
