import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './index.ts';

try {
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  process.stdout.write('Database migrations applied\n');
} finally {
  await pool.end();
}
