import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { listLots, loadLotDetail } from '../queries.js';
import { guard, type App, type AppContext } from '../server.js';
import { verifyLot } from '../verifyLot.js';

const lotIdParams = z.object({ id: z.string().uuid() });

export async function registerLotRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  app.get('/api/sites', { onRequest: guard(), schema: { tags: ['lots'] } }, async () => {
    const rows = await sql`select id, name, kind, country, lat, lng from sites order by name`;
    return rows.map((s) => ({
      id: s.id as string,
      name: s.name as string,
      kind: s.kind as string,
      country: s.country as string,
      lat: s.lat as number,
      lng: s.lng as number,
    }));
  });

  app.get('/api/lots', { onRequest: guard(), schema: { tags: ['lots'] } }, async () => listLots(sql));

  app.get(
    '/api/lots/:id',
    { onRequest: guard(), schema: { tags: ['lots'], params: lotIdParams } },
    async (req, reply) => {
      const detail = await loadLotDetail(sql, req.params.id);
      if (!detail) return reply.code(404).send({ error: 'not_found', message: 'no such lot' });
      return detail;
    },
  );

  app.get(
    '/api/lots/:id/verify',
    {
      onRequest: guard(),
      schema: {
        tags: ['integrity'],
        description:
          'Recompute every payload hash, custodian signature, photo digest, and chain link for this lot from stored data. Reports each break with its seq and check.',
        params: lotIdParams,
      },
    },
    async (req, reply) => {
      const report = await verifyLot(sql, req.params.id);
      if (!report) return reply.code(404).send({ error: 'not_found', message: 'no such lot' });
      return report;
    },
  );

  app.post(
    '/api/lots/:id/certificate',
    {
      onRequest: guard('producer', 'verifier', 'admin'),
      schema: { tags: ['lots'], params: lotIdParams },
    },
    async (req, reply) => {
      const lot = await sql`select id from lots where id = ${req.params.id}`;
      if (lot.length === 0) return reply.code(404).send({ error: 'not_found', message: 'no such lot' });
      const token = randomBytes(8).toString('base64url');
      await sql`insert into share_links (token, lot_id, created_by) values (${token}, ${req.params.id}, ${req.user.sub})`;
      return { token, url: `${ctx.config.publicBaseUrl}/c/${token}` };
    },
  );
}
