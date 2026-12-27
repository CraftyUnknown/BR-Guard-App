import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Keeps small documents by key in memory and writes changed ones away in the background: to a
 * Postgres database if there is one, else to a file. lasting tells whether they survive a restart.
 */
class Store {
  constructor(docs, { lasting, write }) {
    this.docs = docs;
    this.lasting = lasting;
    this.write = write;
    this.dirty = new Map();
    this.busy = Promise.resolve();
  }

  get(key) {
    return this.docs.get(key);
  }

  /** All documents whose key starts with prefix. */
  all(prefix) {
    return [...this.docs].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  }

  put(key, value) {
    this.docs.set(key, value);
    this.#soon(key);
  }

  delete(key) {
    if (this.docs.delete(key)) this.#soon(key);
  }

  #soon(key) {
    this.dirty.set(key, true);
    this.timer ??= setTimeout(() => this.flush().catch((err) => console.error('Could not save:', err.message)), 1000);
    this.timer.unref?.();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const run = async () => {
      const keys = [...this.dirty.keys()];
      this.dirty.clear();
      if (!keys.length) return;
      try {
        await this.write(keys, this.docs);
      } catch (err) {
        // Not written: try these again with the next change.
        for (const k of keys) this.dirty.set(k, true);
        throw err;
      }
    };
    return (this.busy = this.busy.catch(() => {}).then(run));
  }
}

export const memoryStore = () => new Store(new Map(), { lasting: false, write: async () => {} });

export function fileStore(file, { lasting = true } = {}) {
  let docs = new Map();
  // A file that cannot be read is left alone instead of being replaced by an empty one.
  if (existsSync(file)) docs = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))));
  return new Store(docs, {
    lasting,
    async write(keys, all) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(all)), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  });
}

export async function databaseStore(url, { tries = 5, wait = 3000 } = {}) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 10_000 });
  pool.on('error', (err) => console.error('Database:', err.message));
  for (let i = 1; ; i++) {
    try {
      await pool.query('CREATE TABLE IF NOT EXISTS br_guard (key text PRIMARY KEY, value jsonb NOT NULL)');
      break;
    } catch (err) {
      if (i >= tries) {
        await pool.end();
        throw err;
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  const { rows } = await pool.query('SELECT key, value FROM br_guard');
  const store = new Store(new Map(rows.map((r) => [r.key, r.value])), {
    lasting: true,
    async write(keys, docs) {
      const kept = keys.filter((k) => docs.has(k));
      const gone = keys.filter((k) => !docs.has(k));
      if (kept.length) await pool.query('INSERT INTO br_guard (key, value) SELECT * FROM unnest($1::text[], $2::jsonb[]) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [kept, kept.map((k) => JSON.stringify(docs.get(k)))]);
      if (gone.length) await pool.query('DELETE FROM br_guard WHERE key = ANY($1)', [gone]);
    },
  });
  store.close = async () => {
    await store.flush();
    await pool.end();
  };
  return store;
}
