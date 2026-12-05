import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

type Query = <Row extends Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: Row[] }>;

export type Database = {
  query: Query;
  migrate(sql: string): Promise<void>;
  transaction<T>(work: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export function postgres(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  pool.on('error', () => console.error('DATABASE_CONNECTION_LOST'));
  return {
    query: (sql, values) => pool.query(sql, values),
    async migrate(sql) { await pool.query(sql); },
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work((sql, values) => client.query(sql, values));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end()
  };
}

export function embedded(dataDir: string): Database {
  const db = new PGlite(dataDir);
  return {
    query: (sql, values) => db.query(sql, values),
    async migrate(sql) { await db.exec(sql); },
    transaction: work => db.transaction(tx => work((sql, values) => tx.query(sql, values))),
    close: () => db.close()
  };
}
