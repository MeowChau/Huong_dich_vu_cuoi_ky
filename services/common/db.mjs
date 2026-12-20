import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from './runtime.mjs';

export async function connect(schemaUrl, extraMigrations=[]) {
  const db = new pg.Pool({ host: env('DB_HOST'), port: Number(env('DB_PORT', '5432')),
    database: env('DB_NAME'), user: env('DB_USER'), password: env('DB_PASSWORD'),
    connectionTimeoutMillis: 2500, statement_timeout: 8000, max: 6 });
  db.on('error', error => console.error('database connection', error.message));
  const schema = await readFile(schemaUrl, 'utf8');
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(312041)');
    await client.query("CREATE TABLE IF NOT EXISTS migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const applied = await client.query("INSERT INTO migrations (id) VALUES ('001') ON CONFLICT DO NOTHING RETURNING id");
    if (applied.rowCount) {
      await client.query("CREATE TABLE outbox (id uuid PRIMARY KEY, topic text NOT NULL, data jsonb NOT NULL, sent_at timestamptz, tries integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now())");
      await client.query(schema);
    }
    for (const [id,url] of extraMigrations) {
      const migration=await client.query('INSERT INTO migrations(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',[id]);
      if (migration.rowCount) await client.query(await readFile(url,'utf8'));
    }
  });
  return db;
}

export async function transaction(db, operate) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await operate(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

export async function emit(client, topic, data) {
  const id = randomUUID();
  await client.query('INSERT INTO outbox (id,topic,data) VALUES ($1,$2,$3)', [id, topic, JSON.stringify({eventId:id, ...data})]);
}
