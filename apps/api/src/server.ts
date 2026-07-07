import fastifyJwt from '@fastify/jwt';
import fastifyStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { ROLES, type Role } from '@terratrace/shared';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import type { Sql } from './db/client.js';
import { IngestError } from './ingest.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerEventRoutes } from './routes/events.js';
import { registerExportRoutes } from './routes/exportApi.js';
import { registerLotRoutes } from './routes/lots.js';
import { registerPhotoRoutes } from './routes/photos.js';
import { registerPublicRoutes } from './routes/public.js';

export interface JwtUser {
  sub: string;
  role: Role;
  name: string;
  email: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtUser;
    user: JwtUser;
  }
}

export interface AppContext {
  sql: Sql;
  config: Config;
}

export type App = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;

/** Route guard factory: verifies the JWT and (optionally) restricts roles. */
export function guard(...roles: Role[]) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    try {
      await req.jwtVerify();
    } catch {
      await reply.code(401).send({ error: 'unauthorized', message: 'valid bearer token required' });
      return;
    }
    if (roles.length > 0 && !roles.includes(req.user.role)) {
      await reply.code(403).send({ error: 'forbidden', message: `requires role: ${roles.join(' | ')}` });
    }
  };
}

export const anyFieldRole = ROLES.filter((r) => r !== 'admin') as Role[];

export async function buildApp(ctx: AppContext): Promise<App> {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' },
    bodyLimit: 10 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(fastifyJwt, { secret: ctx.config.jwtSecret });

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'TerraTrace API',
        description:
          'Upstream mineral chain-of-custody: tamper-evident per-lot provenance, offline-first capture, standards-aligned export. See docs/standards-mapping.md for regulatory field mapping.',
        version: '0.1.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(fastifySwaggerUi, { routePrefix: '/docs' });

  // Raw photo bytes.
  for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream']) {
    app.addContentTypeParser(mime, { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  }

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof IngestError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    }
    if (err.validation) {
      return reply.code(400).send({ error: 'validation', message: err.message });
    }
    req.log.error(err);
    return reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).send({
      error: 'internal',
      message: err.statusCode && err.statusCode < 500 ? err.message : 'internal server error',
    });
  });

  app.get('/healthz', async () => {
    await ctx.sql`select 1`;
    return { ok: true };
  });
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  await registerAuthRoutes(app, ctx);
  await registerLotRoutes(app, ctx);
  await registerEventRoutes(app, ctx);
  await registerPhotoRoutes(app, ctx);
  await registerPublicRoutes(app, ctx);
  await registerExportRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);

  // Serve the built SPA (single origin keeps the PWA + demo simple).
  if (ctx.config.webDist) {
    await app.register(fastifyStatic, { root: ctx.config.webDist, wildcard: true, index: 'index.html' });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api') && !req.url.startsWith('/docs')) {
        return reply.type('text/html').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found', message: 'no such route' });
    });
  }

  return app;
}
