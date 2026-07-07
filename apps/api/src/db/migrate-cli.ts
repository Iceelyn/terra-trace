import { loadConfig } from '../config.js';
import { createSql } from './client.js';
import { migrate } from './migrate.js';

const sql = createSql(loadConfig().databaseUrl);
try {
  await migrate(sql, console.log);
  console.log('migrations up to date');
} finally {
  await sql.end();
}
