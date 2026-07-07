import {
  generateKeyPair,
  payloadHashOf,
  signHashHex,
  eventPayloadSchema,
  type EventEnvelope,
  type EventPayload,
} from '@terratrace/shared';
import { randomUUID } from 'node:crypto';
import { loadConfig, type Config } from '../src/config.js';
import { createSql, type Sql } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/seed/seed.js';
import { buildApp, type App } from '../src/server.js';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://terratrace:terratrace@localhost:5433/terratrace_test';

export interface TestContext {
  sql: Sql;
  app: App;
  config: Config;
}

/** Fresh schema + migrations + demo seed + app instance. */
export async function setupTestContext(): Promise<TestContext> {
  const config = loadConfig({ ...process.env, DATABASE_URL: TEST_DATABASE_URL, WEB_DIST: '' });
  const sql = createSql(TEST_DATABASE_URL);
  try {
    await sql`select 1`;
  } catch (err) {
    throw new Error(
      `Integration tests need Postgres at ${TEST_DATABASE_URL}.\n` +
        `Start it with: docker compose -f docker-compose.test.yml up -d\n(${String(err)})`,
    );
  }
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate(sql);
  await seed(sql, config, () => {});
  const app = await buildApp({ sql, config });
  return { sql, app, config };
}

export async function login(app: App, email: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  return (res.json() as { token: string }).token;
}

export interface TestDevice {
  userId: string;
  deviceKeyId: string;
  privateKey: string;
  token: string;
}

/** Log in and register a fresh device signing key, like the web app does. */
export async function loginWithDevice(app: App, email: string, password: string): Promise<TestDevice> {
  const token = await login(app, email, password);
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth(token) });
  const userId = (me.json() as { user: { id: string } }).user.id;
  const kp = generateKeyPair();
  const reg = await app.inject({
    method: 'POST',
    url: '/api/devices',
    headers: auth(token),
    payload: { publicKey: kp.publicKey, label: 'test device' },
  });
  if (reg.statusCode !== 200) throw new Error(`device registration failed: ${reg.body}`);
  return { userId, deviceKeyId: (reg.json() as { id: string }).id, privateKey: kp.privateKey, token };
}

export function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

/** Build a signed envelope exactly like a capturing device. */
export function signedEnvelope(
  device: TestDevice,
  payloadBase: Omit<EventPayload, 'v' | 'captureId' | 'actor'> & { captureId?: string },
): EventEnvelope {
  const payload = eventPayloadSchema.parse({
    v: 1,
    captureId: payloadBase.captureId ?? randomUUID(),
    actor: { userId: device.userId, deviceKeyId: device.deviceKeyId },
    ...payloadBase,
  });
  const payloadHash = payloadHashOf(payload);
  return { payload, payloadHash, signature: signHashHex(payloadHash, device.privateKey) };
}

export async function disableAppendOnlyTrigger(sql: Sql): Promise<void> {
  await sql`alter table custody_events disable trigger custody_events_append_only`;
}

export async function enableAppendOnlyTrigger(sql: Sql): Promise<void> {
  await sql`alter table custody_events enable trigger custody_events_append_only`;
}
