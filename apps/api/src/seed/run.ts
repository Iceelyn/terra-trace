import { loadConfig } from '../config.js';
import { createSql } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { seed } from './seed.js';

const config = loadConfig();
const sql = createSql(config.databaseUrl);
try {
  await migrate(sql, console.log);
  await seed(sql, config, console.log);
} finally {
  await sql.end();
}
