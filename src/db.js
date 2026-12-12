import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const { Pool } = pg;

export class AppDatabase {
  constructor({ dataDir, databaseUrl = process.env.DATABASE_URL || '' }) {
    this.dataDir = dataDir;
    this.databaseUrl = String(databaseUrl || '').trim();
    this.mode = this.databaseUrl ? 'postgres' : 'sqlite';
    this.dbPath = path.join(this.dataDir, 'chatagent.db');
    this.sqlite = null;
    this.pool = null;
  }

  async init() {
    if (this.mode === 'postgres') {
      this.pool = new Pool({
        connectionString: this.databaseUrl,
        ssl: this.databaseUrl.includes('localhost') || this.databaseUrl.includes('127.0.0.1')
          ? false
          : { rejectUnauthorized: false },
      });
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT,
          google_sub TEXT,
          picture TEXT,
          role TEXT NOT NULL DEFAULT 'user',
          created_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS admin_grants (
          email TEXT PRIMARY KEY,
          granted_by TEXT NOT NULL,
          created_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_config (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_stores (
          user_id TEXT PRIMARY KEY,
          state_json TEXT NOT NULL,
          updated_at BIGINT NOT NULL
        );
      `);
      return;
    }

    this.sqlite = new DatabaseSync(this.dbPath);
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        google_sub TEXT,
        picture TEXT,
        role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_grants (
        email TEXT PRIMARY KEY,
        granted_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_stores (
        user_id TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const cols = this.sqlite.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    if (!cols.includes('role')) {
      this.sqlite.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    }
  }

  async close() {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
    }
    if (this.sqlite) {
      try {
        this.sqlite.close();
      } catch {
        // ignore
      }
      this.sqlite = null;
    }
  }

  async getUserCount() {
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query('SELECT COUNT(*)::int AS count FROM users');
      return Number(rows[0]?.count || 0);
    }
    const row = this.sqlite.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row?.count || 0);
  }

  async getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query(
        'SELECT id, name, email, password_hash, google_sub, picture, role, created_at FROM users WHERE email = $1',
        [clean]
      );
      return rows[0] ? { ...rows[0], created_at: Number(rows[0].created_at) } : null;
    }
    return (
      this.sqlite
        .prepare('SELECT id, name, email, password_hash, google_sub, picture, role, created_at FROM users WHERE email = ?')
        .get(clean) || null
    );
  }

  async getUserById(id) {
    if (!id) return null;
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query(
        'SELECT id, name, email, google_sub, picture, role, created_at FROM users WHERE id = $1',
        [String(id)]
      );
      return rows[0] ? { ...rows[0], created_at: Number(rows[0].created_at) } : null;
    }
    return (
      this.sqlite
        .prepare('SELECT id, name, email, google_sub, picture, role, created_at FROM users WHERE id = ?')
        .get(String(id)) || null
    );
  }

  async listAllUsers() {
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query(
        'SELECT id, name, email, role, password_hash, google_sub, created_at FROM users ORDER BY created_at DESC'
      );
      return rows.map((r) => ({ ...r, created_at: Number(r.created_at) }));
    }
    return this.sqlite
      .prepare('SELECT id, name, email, role, password_hash, google_sub, created_at FROM users ORDER BY created_at DESC')
      .all();
  }

  async listAllUserIdsAsc() {
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query('SELECT id FROM users ORDER BY created_at ASC');
      return rows.map((r) => r.id);
    }
    return this.sqlite.prepare('SELECT id FROM users ORDER BY created_at ASC').all().map((r) => r.id);
  }

  async insertUser({ id, name, email, passwordHash, googleSub, picture, role, createdAt }) {
    if (this.mode === 'postgres') {
      await this.pool.query(
        'INSERT INTO users (id, name, email, password_hash, google_sub, picture, role, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [id, name, email, passwordHash, googleSub, picture, role, createdAt]
      );
      return;
    }
    this.sqlite
      .prepare(
        'INSERT INTO users (id, name, email, password_hash, google_sub, picture, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, name, email, passwordHash, googleSub, picture, role, createdAt);
  }

  async updateGoogleFields(id, { name, googleSub, picture }) {
    if (this.mode === 'postgres') {
      await this.pool.query('UPDATE users SET name = $1, google_sub = $2, picture = $3 WHERE id = $4', [
        name,
        googleSub,
        picture,
        id,
      ]);
      return;
    }
    this.sqlite
      .prepare('UPDATE users SET name = ?, google_sub = ?, picture = ? WHERE id = ?')
      .run(name, googleSub, picture, id);
  }

  async updateUserRoleById(id, role) {
    if (this.mode === 'postgres') {
      await this.pool.query('UPDATE users SET role = $1 WHERE id = $2', [role, id]);
      return;
    }
    this.sqlite.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  }

  async updateUserRoleByEmail(email, role) {
    if (this.mode === 'postgres') {
      await this.pool.query('UPDATE users SET role = $1 WHERE email = $2', [role, email]);
      return;
    }
    this.sqlite.prepare('UPDATE users SET role = ? WHERE email = ?').run(role, email);
  }

  async listAdminGrants() {
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query('SELECT email, created_at FROM admin_grants ORDER BY created_at DESC');
      return rows.map((r) => ({ email: r.email.toLowerCase(), createdAt: Number(r.created_at) }));
    }
    return this.sqlite
      .prepare('SELECT email, created_at FROM admin_grants ORDER BY created_at DESC')
      .all()
      .map((r) => ({ email: r.email.toLowerCase(), createdAt: r.created_at }));
  }

  async upsertAdminGrant(email, grantedBy, createdAt) {
    if (this.mode === 'postgres') {
      await this.pool.query(
        'INSERT INTO admin_grants (email, granted_by, created_at) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET granted_by = EXCLUDED.granted_by, created_at = EXCLUDED.created_at',
        [email, grantedBy, createdAt]
      );
      return;
    }
    this.sqlite
      .prepare('INSERT OR REPLACE INTO admin_grants (email, granted_by, created_at) VALUES (?, ?, ?)')
      .run(email, grantedBy, createdAt);
  }

  async deleteAdminGrant(email) {
    if (this.mode === 'postgres') {
      await this.pool.query('DELETE FROM admin_grants WHERE email = $1', [email]);
      return;
    }
    this.sqlite.prepare('DELETE FROM admin_grants WHERE email = ?').run(email);
  }

  async getConfig(key) {
    if (this.mode === 'postgres') {
      const { rows } = await this.pool.query('SELECT value FROM app_config WHERE key = $1', [key]);
      return rows[0]?.value ? JSON.parse(rows[0].value) : null;
    }
    const row = this.sqlite.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
    return row?.value ? JSON.parse(row.value) : null;
  }

  async setConfig(key, obj) {
    const raw = JSON.stringify(obj);
    if (this.mode === 'postgres') {
      await this.pool.query(
        'INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        [key, raw]
      );
      return;
    }
    this.sqlite.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(key, raw);
  }

  async getUserStore(userId) {
    if (this.mode === 'postgres') {
      if (!this.pool) return null;
      const { rows } = await this.pool.query('SELECT state_json FROM user_stores WHERE user_id = $1', [userId]);
      return rows[0]?.state_json ? JSON.parse(rows[0].state_json) : null;
    }
    if (!this.sqlite) return null;
    const row = this.sqlite.prepare('SELECT state_json FROM user_stores WHERE user_id = ?').get(userId);
    return row?.state_json ? JSON.parse(row.state_json) : null;
  }

  async saveUserStore(userId, state) {
    const raw = JSON.stringify(state);
    const now = Date.now();
    if (this.mode === 'postgres') {
      if (!this.pool) return;
      await this.pool.query(
        'INSERT INTO user_stores (user_id, state_json, updated_at) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET state_json = EXCLUDED.state_json, updated_at = EXCLUDED.updated_at',
        [userId, raw, now]
      );
      return;
    }
    if (!this.sqlite) return;
    this.sqlite
      .prepare('INSERT OR REPLACE INTO user_stores (user_id, state_json, updated_at) VALUES (?, ?, ?)')
      .run(userId, raw, now);
  }
}
