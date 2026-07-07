import { sha256Hex, sha256HexSchema } from '@terratrace/shared';
import { z } from 'zod';
import { anyFieldRole, guard, type App, type AppContext } from '../server.js';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const params = z.object({ sha256: sha256HexSchema });

export async function registerPhotoRoutes(app: App, ctx: AppContext): Promise<void> {
  const { sql } = ctx;

  // Content-addressed, idempotent upload: the URL *is* the hash, and the server
  // recomputes it from the received bytes before storing.
  app.put(
    '/api/photos/:sha256',
    { onRequest: guard(...anyFieldRole), schema: { tags: ['capture'], params } },
    async (req, reply) => {
      const body = req.body;
      if (!Buffer.isBuffer(body)) {
        return reply.code(415).send({ error: 'bad_content_type', message: 'send raw image bytes (image/jpeg, image/png, image/webp)' });
      }
      if (body.length === 0 || body.length > MAX_PHOTO_BYTES) {
        return reply.code(413).send({ error: 'bad_size', message: `photo must be 1..${MAX_PHOTO_BYTES} bytes` });
      }
      const actual = sha256Hex(new Uint8Array(body));
      if (actual !== req.params.sha256) {
        return reply.code(400).send({ error: 'hash_mismatch', message: `bytes hash to ${actual}, URL claims ${req.params.sha256}` });
      }
      const mime = req.headers['content-type'] === 'application/octet-stream' ? 'image/jpeg' : (req.headers['content-type'] ?? 'image/jpeg');
      const inserted = await sql`
        insert into photos (sha256, mime, bytes, size_bytes, uploaded_by)
        values (${actual}, ${mime}, ${body}, ${body.length}, ${req.user.sub})
        on conflict (sha256) do nothing
        returning sha256
      `;
      return { sha256: actual, deduplicated: inserted.length === 0 };
    },
  );

  // Auth via bearer header or ?access_token= — <img> tags cannot set headers.
  app.get(
    '/api/photos/:sha256',
    { schema: { tags: ['capture'], params, querystring: z.object({ access_token: z.string().optional() }) } },
    async (req, reply) => {
      try {
        if (req.query.access_token) {
          app.jwt.verify(req.query.access_token);
        } else {
          await req.jwtVerify();
        }
      } catch {
        return reply.code(401).send({ error: 'unauthorized', message: 'valid token required' });
      }
      const rows = await sql`select mime, bytes from photos where sha256 = ${req.params.sha256}`;
      const photo = rows[0];
      if (!photo) return reply.code(404).send({ error: 'not_found', message: 'no such photo' });
      return reply.type(photo.mime as string).send(Buffer.from(photo.bytes as Uint8Array));
    },
  );
}
