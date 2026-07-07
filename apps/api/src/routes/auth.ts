import { pubKeyHexSchema, type Role } from '@terratrace/shared';
import { z } from 'zod';
import { verifyPassword } from '../passwords.js';
import { anyFieldRole, guard, type App, type AppContext } from '../server.js';

export async function registerAuthRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  app.post(
    '/api/auth/login',
    {
      schema: {
        tags: ['auth'],
        body: z.object({ email: z.string().email(), password: z.string().min(1) }),
        response: {
          200: z.object({
            token: z.string(),
            user: z.object({ id: z.string(), email: z.string(), name: z.string(), role: z.string() }),
          }),
          401: z.object({ error: z.string(), message: z.string() }),
        },
      },
    },
    async (req, reply) => {
      const { email, password } = req.body;
      const rows = await sql`select id, email, name, role, password_hash from users where email = ${email.toLowerCase()}`;
      const user = rows[0];
      if (!user || !verifyPassword(password, user.password_hash as string)) {
        return reply.code(401).send({ error: 'bad_credentials', message: 'invalid email or password' } as never);
      }
      const token = app.jwt.sign(
        { sub: user.id as string, role: user.role as Role, name: user.name as string, email: user.email as string },
        { expiresIn: '12h' },
      );
      return {
        token,
        user: { id: user.id as string, email: user.email as string, name: user.name as string, role: user.role as string },
      };
    },
  );

  app.get('/api/auth/me', { onRequest: guard(), schema: { tags: ['auth'] } }, async (req) => {
    const devices = await sql`
      select id, public_key, label, created_at, revoked_at
      from device_keys where user_id = ${req.user.sub} order by created_at asc
    `;
    return {
      user: { id: req.user.sub, email: req.user.email, name: req.user.name, role: req.user.role },
      devices: devices.map((d) => ({
        id: d.id as string,
        publicKey: (d.public_key as string).trim(),
        label: d.label as string,
        createdAt: (d.created_at as Date).toISOString(),
        revoked: d.revoked_at !== null,
      })),
    };
  });

  // Register (or re-label) this device's signing key. Trust-on-first-use for
  // the MVP; production would gate this behind admin attestation.
  app.post(
    '/api/devices',
    {
      onRequest: guard(...anyFieldRole),
      schema: {
        tags: ['auth'],
        body: z.object({ publicKey: pubKeyHexSchema, label: z.string().max(120).default('') }),
        response: { 200: z.object({ id: z.string(), publicKey: z.string() }) },
      },
    },
    async (req) => {
      const rows = await sql`
        insert into device_keys (user_id, public_key, label)
        values (${req.user.sub}, ${req.body.publicKey}, ${req.body.label})
        on conflict (user_id, public_key) do update set label = excluded.label
        returning id, public_key
      `;
      return { id: rows[0]!.id as string, publicKey: (rows[0]!.public_key as string).trim() };
    },
  );
}
