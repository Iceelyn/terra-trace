import { loadConfig } from './config.js';
import { createSql } from './db/client.js';
import { migrate } from './db/migrate.js';
import { seed } from './seed/seed.js';
import { buildApp } from './server.js';

const config = loadConfig();
const sql = createSql(config.databaseUrl);

// The database container may still be starting; retry briefly.
let lastErr: unknown;
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    await sql`select 1`;
    lastErr = null;
    break;
  } catch (err) {
    lastErr = err;
    await new Promise((r) => setTimeout(r, 1000));
  }
}
if (lastErr) throw lastErr;

if (process.env.RUN_MIGRATIONS !== '0') {
  await migrate(sql, console.log);
}
if (process.env.SEED_ON_START === '1') {
  await seed(sql, config, console.log);
}

const app = await buildApp({ sql, config });
await app.listen({ port: config.port, host: config.host });
console.log(`TerraTrace API listening on http://${config.host}:${config.port}`);
