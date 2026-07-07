import { sha256HexSchema } from '@terratrace/shared';
import { z } from 'zod';
import { loadLotDetail } from '../queries.js';
import type { App, AppContext } from '../server.js';
import { verifyLot } from '../verifyLot.js';

/**
 * Public certificate endpoints — no auth; access is scoped by the unguessable
 * share token. Backs the /c/:token certificate page and its QR code.
 */
export async function registerPublicRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  async function lotIdForToken(token: string): Promise<string | null> {
    const rows = await sql`select lot_id from share_links where token = ${token}`;
    return rows.length > 0 ? (rows[0]!.lot_id as string) : null;
  }

  app.get(
    '/api/public/certificates/:token',
    { schema: { tags: ['public'], params: z.object({ token: z.string().min(4).max(64) }) } },
    async (req, reply) => {
      const lotId = await lotIdForToken(req.params.token);
      if (!lotId) return reply.code(404).send({ error: 'not_found', message: 'no such certificate' });
      const [detail, verification] = await Promise.all([loadLotDetail(sql, lotId), verifyLot(sql, lotId)]);
      return { ...detail, verification };
    },
  );

  app.get(
    '/api/public/certificates/:token/photos/:sha256',
    {
      schema: {
        tags: ['public'],
        params: z.object({ token: z.string().min(4).max(64), sha256: sha256HexSchema }),
      },
    },
    async (req, reply) => {
      const lotId = await lotIdForToken(req.params.token);
      if (!lotId) return reply.code(404).send({ error: 'not_found', message: 'no such certificate' });
      // Only photos actually referenced by this lot's signed payloads are exposed.
      const referenced = await sql`
        select 1 from custody_events
        where lot_id = ${lotId}
          and exists (
            select 1 from jsonb_array_elements(payload -> 'photos') ph
            where ph ->> 'sha256' = ${req.params.sha256}
          )
        limit 1
      `;
      if (referenced.length === 0) return reply.code(404).send({ error: 'not_found', message: 'photo not part of this certificate' });
      const rows = await sql`select mime, bytes from photos where sha256 = ${req.params.sha256}`;
      const photo = rows[0];
      if (!photo) return reply.code(404).send({ error: 'not_found', message: 'no such photo' });
      return reply.type(photo.mime as string).send(Buffer.from(photo.bytes as Uint8Array));
    },
  );
}
