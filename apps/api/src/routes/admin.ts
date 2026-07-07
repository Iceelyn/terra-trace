import { randomBytes } from 'node:crypto';
import { sha256Hex } from '@terratrace/shared';
import { z } from 'zod';
import { guard, type App, type AppContext } from '../server.js';

export async function registerAdminRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  app.get('/api/admin/users', { onRequest: guard('admin'), schema: { tags: ['admin'] } }, async () => {
    const rows = await sql`
      select u.id, u.email, u.name, u.role, u.created_at,
             (select count(*) from device_keys k where k.user_id = u.id and k.revoked_at is null) as active_keys
      from users u order by u.role, u.email
    `;
    return rows.map((u) => ({
      id: u.id as string,
      email: u.email as string,
      name: u.name as string,
      role: u.role as string,
      createdAt: (u.created_at as Date).toISOString(),
      activeKeys: Number(u.active_keys),
    }));
  });

  app.get('/api/admin/api-keys', { onRequest: guard('admin'), schema: { tags: ['admin'] } }, async () => {
    const rows = await sql`select id, name, created_at, last_used_at from api_keys order by created_at`;
    return rows.map((k) => ({
      id: k.id as string,
      name: k.name as string,
      createdAt: (k.created_at as Date).toISOString(),
      lastUsedAt: k.last_used_at ? (k.last_used_at as Date).toISOString() : null,
    }));
  });

  app.post(
    '/api/admin/api-keys',
    {
      onRequest: guard('admin'),
      schema: {
        tags: ['admin'],
        description: 'Create a downstream consumer API key. The plaintext key is returned once and stored only as a SHA-256 hash.',
        body: z.object({ name: z.string().min(1).max(120) }),
      },
    },
    async (req) => {
      const key = `tt_live_${randomBytes(24).toString('base64url')}`;
      const rows = await sql`
        insert into api_keys (name, key_hash) values (${req.body.name}, ${sha256Hex(key)}) returning id
      `;
      return { id: rows[0]!.id as string, name: req.body.name, key };
    },
  );
}
