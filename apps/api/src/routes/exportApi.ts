import { sha256Hex } from '@terratrace/shared';
import { z } from 'zod';
import { buildProvenanceRecord } from '../exportRecord.js';
import type { App, AppContext } from '../server.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Downstream handoff: read-only, API-key-scoped endpoints returning the
 * standardized provenance record (see docs/standards-mapping.md). Keys are
 * stored hashed; the plaintext is shown once at creation.
 */
export async function registerExportRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  async function requireApiKey(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const key = req.headers['x-api-key'];
    if (typeof key !== 'string' || key.length === 0) {
      await reply.code(401).send({ error: 'missing_api_key', message: 'X-API-Key header required' });
      return;
    }
    const rows = await sql`select id from api_keys where key_hash = ${sha256Hex(key)}`;
    if (rows.length === 0) {
      await reply.code(403).send({ error: 'invalid_api_key', message: 'unrecognized API key' });
      return;
    }
    await sql`update api_keys set last_used_at = now() where id = ${rows[0]!.id}`;
  }

  app.get(
    '/api/export/v1/lots',
    { onRequest: requireApiKey, schema: { tags: ['export'], security: [{ apiKey: [] }] } },
    async () => {
      const rows = await sql`
        select l.code, l.mineral, l.status, l.created_at, s.country
        from lots l join sites s on s.id = l.mine_site_id order by l.created_at
      `;
      return rows.map((r) => ({
        code: r.code as string,
        mineral: r.mineral as string,
        status: r.status as string,
        country: r.country as string,
        createdAt: (r.created_at as Date).toISOString(),
      }));
    },
  );

  app.get(
    '/api/export/v1/lots/:code/provenance',
    {
      onRequest: requireApiKey,
      schema: {
        tags: ['export'],
        security: [{ apiKey: [] }],
        description:
          'Standardized, hash-stamped provenance record (schema terratrace.provenance/1.0). recordHash = SHA-256 of the canonical JSON of the record minus the recordHash field; recipients re-verify offline.',
        params: z.object({ code: z.string().min(1).max(32) }),
      },
    },
    async (req, reply) => {
      const record = await buildProvenanceRecord(sql, req.params.code);
      if (!record) return reply.code(404).send({ error: 'not_found', message: 'no such lot' });
      return record;
    },
  );
}
