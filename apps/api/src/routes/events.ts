import { eventEnvelopeSchema } from '@terratrace/shared';
import { ingestEvent } from '../ingest.js';
import { anyFieldRole, guard, type App, type AppContext } from '../server.js';

export async function registerEventRoutes(app: App, ctx: AppContext): Promise<void> {
  app.post(
    '/api/events',
    {
      onRequest: guard(...anyFieldRole),
      schema: {
        tags: ['capture'],
        description:
          'Anchor a device-signed capture into its lot chain. Idempotent on payload.captureId: replays return the stored result with deduplicated=true. The server assigns seq/prevHash (chain ordering authority); the device signature covers the payload content.',
        body: eventEnvelopeSchema,
      },
    },
    async (req) =>
      ingestEvent(ctx.sql, req.body, { id: req.user.sub, role: req.user.role }),
  );
}
