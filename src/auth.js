import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

const SESSION_COOKIE = 'chatagent_session';
const STATE_COOKIE = 'chatagent_oauth_state';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PRIMARY_ADMIN_EMAIL = 'kanikecharankumar21@gmail.com';

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

export function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isSecureRequest(req) {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function getRequestOrigin(req, configuredPublicUrl = '') {
  if (configuredPublicUrl) {
    return configuredPublicUrl.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || (req.secure ? 'https' : 'http');
  const host = req.headers['x-forwarded-host']?.split(',')[0]?.trim() || req.headers.host || 'localhost:3847';
  return `${proto}://${host}`;
}

export function isValidEmail(email) {
  return EMAIL_REGEX.test(String(email || '').trim());
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export class AuthManager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.filePath = path.join(this.dataDir, 'auth.json');
    this.dbPath = path.join(this.dataDir, 'chatagent.db');
    this.db = new DatabaseSync(this.dbPath);
    this._initDb();
    this.config = this._loadConfig();
    this._migrateLegacyLocalAccount();
  }

  _initDb() {
    this.db.exec(`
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
    `);
    // Safe migration for existing databases created before role column
    const cols = this.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    if (!cols.includes('role')) {
      this.db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    }
    // Enforce kanikecharankumar21@gmail.com as primary admin and demote unauthorized legacy admins
    this._syncAdminRolesWithGrants();
  }

  _syncAdminRolesWithGrants() {
    const grantedRows = this.db.prepare('SELECT email FROM admin_grants').all();
    const allowedAdminSet = new Set([PRIMARY_ADMIN_EMAIL, ...grantedRows.map((r) => r.email.toLowerCase())]);
    const allUsers = this.db.prepare('SELECT id, email, role FROM users').all();
    for (const u of allUsers) {
      const shouldBeAdmin = allowedAdminSet.has(String(u.email || '').toLowerCase());
      const targetRole = shouldBeAdmin ? 'admin' : 'user';
      if (u.role !== targetRole) {
        this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(targetRole, u.id);
      }
    }
  }

  _loadConfig() {
    const defaults = {
      sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
      googleClientId: process.env.GOOGLE_CLIENT_ID || '',
      googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      publicUrl: process.env.PUBLIC_URL || '',
      allowedEmails: process.env.ALLOWED_GOOGLE_EMAIL
        ? process.env.ALLOWED_GOOGLE_EMAIL.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
        : [],
      lockToFirstUser: false,
      localAccount: null,
    };

    if (!fs.existsSync(this.filePath)) {
      this._saveConfig(defaults);
      return defaults;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const merged = {
        ...defaults,
        ...parsed,
        googleClientId: process.env.GOOGLE_CLIENT_ID || parsed.googleClientId || '',
        googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || parsed.googleClientSecret || '',
        publicUrl: process.env.PUBLIC_URL || parsed.publicUrl || '',
        allowedEmails: Array.isArray(parsed.allowedEmails)
          ? parsed.allowedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
          : defaults.allowedEmails,
      };
      if (!merged.sessionSecret) {
        merged.sessionSecret = crypto.randomBytes(32).toString('hex');
      }
      return merged;
    } catch {
      this._saveConfig(defaults);
      return defaults;
    }
  }

  _saveConfig(data = this.config) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  _migrateLegacyLocalAccount() {
    const acc = this.config.localAccount;
    if (!acc?.email || !acc?.passwordHash) return;
    const existing = this.getUserByEmail(acc.email);
    if (!existing) {
      const id = `usr_${crypto.createHash('sha256').update(acc.email).digest('hex').slice(0, 16)}`;
      const combinedHash = `${acc.salt}:${acc.passwordHash}`;
      this.db
        .prepare(
          'INSERT INTO users (id, name, email, password_hash, google_sub, picture, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, acc.name || acc.email.split('@')[0], acc.email, combinedHash, '', '', Date.now());
    }
    this.config.localAccount = null;
    this._saveConfig();
  }

  close() {
    try {
      this.db.close();
    } catch {
      // ignore close error
    }
  }

  getUserCount() {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row?.count || 0);
  }

  getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    return this.db.prepare('SELECT id, name, email, password_hash, google_sub, picture, role, created_at FROM users WHERE email = ?').get(clean) || null;
  }

  getUserById(id) {
    if (!id) return null;
    return this.db.prepare('SELECT id, name, email, google_sub, picture, role, created_at FROM users WHERE id = ?').get(String(id)) || null;
  }

  _getAdminEmails() {
    const granted = this.db.prepare('SELECT email FROM admin_grants').all().map((r) => r.email.toLowerCase());
    const fromEnv = String(process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    return [...new Set([PRIMARY_ADMIN_EMAIL, ...granted, ...fromEnv])];
  }

  _resolveRoleForNewUser(email) {
    const clean = String(email || '').trim().toLowerCase();
    return this._getAdminEmails().includes(clean) ? 'admin' : 'user';
  }

  isPrimaryAdmin(user) {
    if (!user) return false;
    return String(user.email || '').trim().toLowerCase() === PRIMARY_ADMIN_EMAIL;
  }

  isAdmin(user) {
    if (!user) return false;
    const email = String(user.email || '').trim().toLowerCase();
    if (email && this._getAdminEmails().includes(email)) return true;
    const id = user.userId || user.id || user.sub;
    const dbUser = id ? this.getUserById(id) : email ? this.getUserByEmail(email) : null;
    return dbUser?.role === 'admin';
  }

  grantAdminByEmail(targetEmail, actorUser) {
    if (!this.isPrimaryAdmin(actorUser)) {
      const err = new Error(`Only ${PRIMARY_ADMIN_EMAIL} can grant admin access.`);
      err.statusCode = 403;
      throw err;
    }
    const clean = String(targetEmail || '').trim().toLowerCase();
    if (!isValidEmail(clean)) {
      throw new Error('Enter a valid email address.');
    }
    if (clean === PRIMARY_ADMIN_EMAIL) {
      return { email: clean, role: 'admin' };
    }
    this.db
      .prepare('INSERT OR REPLACE INTO admin_grants (email, granted_by, created_at) VALUES (?, ?, ?)')
      .run(clean, PRIMARY_ADMIN_EMAIL, Date.now());
    this.db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(clean);
    return { email: clean, role: 'admin' };
  }

  revokeAdminByEmail(targetEmail, actorUser) {
    if (!this.isPrimaryAdmin(actorUser)) {
      const err = new Error(`Only ${PRIMARY_ADMIN_EMAIL} can remove admin access.`);
      err.statusCode = 403;
      throw err;
    }
    const clean = String(targetEmail || '').trim().toLowerCase();
    if (clean === PRIMARY_ADMIN_EMAIL) {
      throw new Error(`Cannot remove primary admin (${PRIMARY_ADMIN_EMAIL}).`);
    }
    this.db.prepare('DELETE FROM admin_grants WHERE email = ?').run(clean);
    this.db.prepare("UPDATE users SET role = 'user' WHERE email = ?").run(clean);
    return { email: clean, role: 'user' };
  }

  listGrantedAdminEmails() {
    return this.db
      .prepare('SELECT email, created_at FROM admin_grants ORDER BY created_at DESC')
      .all()
      .map((r) => ({ email: r.email, createdAt: r.created_at }));
  }

  listUsersForAdmin() {
    const rows = this.db
      .prepare('SELECT id, name, email, role, password_hash, google_sub, created_at FROM users ORDER BY created_at DESC')
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: this.isAdmin(r) ? 'admin' : 'user',
      isPrimaryAdmin: r.email.toLowerCase() === PRIMARY_ADMIN_EMAIL,
      authMethod: r.google_sub && r.password_hash ? 'Google + Email' : r.google_sub ? 'Google' : 'Email',
      createdAt: r.created_at,
    }));
  }

  listAllUserIds() {
    return this.db
      .prepare('SELECT id FROM users ORDER BY created_at ASC')
      .all()
      .map((r) => r.id);
  }

  isGoogleConfigured() {
    return Boolean(this.config.googleClientId && this.config.googleClientSecret);
  }

  hasAnyUser() {
    return this.getUserCount() > 0;
  }

  isAuthActive() {
    return this.isGoogleConfigured() || this.hasAnyUser();
  }

  registerUser({ name, email, password, confirmPassword }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim() || cleanEmail.split('@')[0];

    if (!isValidEmail(cleanEmail)) {
      throw new Error('Please enter a valid email address (e.g. name@gmail.com).');
    }
    if (!password || String(password).length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    if (confirmPassword !== undefined && String(password) !== String(confirmPassword)) {
      throw new Error('Passwords do not match.');
    }
    if (!this.isEmailAllowed(cleanEmail)) {
      throw new Error(`Registration is restricted for ${cleanEmail}.`);
    }

    const existing = this.getUserByEmail(cleanEmail);
    if (existing) {
      const err = new Error('An account with this email already exists. Please sign in.');
      err.statusCode = 409;
      throw err;
    }

    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const passwordHash = hashPassword(password);
    const role = this._resolveRoleForNewUser(cleanEmail);
    this.db
      .prepare(
        'INSERT INTO users (id, name, email, password_hash, google_sub, picture, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, cleanName, cleanEmail, passwordHash, '', '', role, Date.now());

    return {
      id,
      sub: id,
      email: cleanEmail,
      name: cleanName,
      picture: '',
      role,
      isAdmin: role === 'admin',
    };
  }

  authenticateLocalUser(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) return null;
    const row = this.getUserByEmail(cleanEmail);
    if (!row || !row.password_hash) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    if (!this.isEmailAllowed(row.email)) return null;
    return {
      id: row.id,
      sub: row.id,
      email: row.email,
      name: row.name,
      picture: row.picture || '',
      role: row.role || 'user',
      isAdmin: this.isAdmin(row),
    };
  }

  upsertGoogleUser({ sub, email, name, picture }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || cleanEmail.split('@')[0]).trim();
    const existing = this.getUserByEmail(cleanEmail);

    if (existing) {
      this.db
        .prepare('UPDATE users SET name = ?, google_sub = ?, picture = ? WHERE id = ?')
        .run(existing.name || cleanName, String(sub || existing.google_sub || ''), String(picture || existing.picture || ''), existing.id);
      return {
        id: existing.id,
        sub: existing.id,
        email: existing.email,
        name: existing.name || cleanName,
        picture: picture || existing.picture || '',
        role: existing.role || 'user',
        isAdmin: this.isAdmin(existing),
      };
    }

    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const role = this._resolveRoleForNewUser(cleanEmail);
    this.db
      .prepare(
        'INSERT INTO users (id, name, email, password_hash, google_sub, picture, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, cleanName, cleanEmail, null, String(sub || ''), String(picture || ''), role, Date.now());

    return {
      id,
      sub: id,
      email: cleanEmail,
      name: cleanName,
      picture: picture || '',
      role,
      isAdmin: role === 'admin',
    };
  }

  updateConfig(patch = {}) {
    if (typeof patch.googleClientId === 'string') {
      this.config.googleClientId = patch.googleClientId.trim();
    }
    if (typeof patch.googleClientSecret === 'string' && patch.googleClientSecret.trim() !== '') {
      this.config.googleClientSecret = patch.googleClientSecret.trim();
    } else if (patch.clearClientSecret) {
      this.config.googleClientSecret = '';
    }
    if (typeof patch.publicUrl === 'string') {
      this.config.publicUrl = patch.publicUrl.trim().replace(/\/+$/, '');
    }
    if (Array.isArray(patch.allowedEmails)) {
      this.config.allowedEmails = [
        ...new Set(patch.allowedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)),
      ];
    } else if (typeof patch.allowedEmail === 'string') {
      const clean = patch.allowedEmail.trim().toLowerCase();
      this.config.allowedEmails = clean ? [clean] : [];
    }
    if (typeof patch.lockToFirstUser === 'boolean') {
      this.config.lockToFirstUser = patch.lockToFirstUser;
    }
    this._saveConfig();
    return this.getPublicConfig();
  }

  getPublicConfig(req = null) {
    const origin = req ? getRequestOrigin(req, this.config.publicUrl) : this.config.publicUrl || 'http://localhost:3847';
    return {
      googleConfigured: this.isGoogleConfigured(),
      hasAnyUser: this.hasAnyUser(),
      userCount: this.getUserCount(),
      authActive: this.isAuthActive(),
      hasClientSecret: Boolean(this.config.googleClientSecret),
      googleClientIdPreview: this.config.googleClientId
        ? `${this.config.googleClientId.slice(0, 12)}...${this.config.googleClientId.slice(-14)}`
        : '',
      publicUrl: this.config.publicUrl,
      allowedEmails: this.config.allowedEmails,
      lockToFirstUser: this.config.lockToFirstUser,
      redirectUri: `${origin}/auth/google/callback`,
    };
  }

  signSession(user) {
    const userId = user.id || user.sub;
    const payload = {
      userId,
      sub: userId,
      email: String(user.email || '').toLowerCase(),
      name: user.name || user.email,
      picture: user.picture || '',
      exp: Date.now() + SESSION_TTL_MS,
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', this.config.sessionSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifySessionToken(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expected = crypto.createHmac('sha256', this.config.sessionSecret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
      const payload = JSON.parse(base64UrlDecode(encoded));
      if (!payload?.email || !payload?.exp || payload.exp < Date.now()) return null;
      if (this.config.allowedEmails.length > 0 && !this.config.allowedEmails.includes(payload.email.toLowerCase())) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  getSessionFromRequest(req) {
    const cookies = parseCookies(req?.headers?.cookie || '');
    return this.verifySessionToken(cookies[SESSION_COOKIE]);
  }

  setSessionCookie(res, req, user) {
    const token = this.signSession(user);
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    const parts = [
      `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isSecureRequest(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  clearSessionCookie(res, req) {
    const parts = [
      `${SESSION_COOKIE}=`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=0',
    ];
    if (isSecureRequest(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  isEmailAllowed(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return false;
    if (this.config.allowedEmails.length === 0) return true;
    return this.config.allowedEmails.includes(clean);
  }

  createRouter({ onUserCreated, onLogout } = {}) {
    const router = express.Router();

    router.get('/status', (req, res) => {
      const user = this.getSessionFromRequest(req);
      res.json({
        authenticated: Boolean(user),
        user: user
          ? {
              id: user.userId || user.sub,
              email: user.email,
              name: user.name,
              picture: user.picture,
              isAdmin: this.isAdmin(user),
              isPrimaryAdmin: this.isPrimaryAdmin(user),
            }
          : null,
        ...this.getPublicConfig(req),
      });
    });

    router.post('/setup', (req, res) => {
      const user = this.getSessionFromRequest(req);
      if (this.isGoogleConfigured() && !user) {
        return res.status(401).json({ ok: false, error: 'Sign in first to update OAuth settings.' });
      }
      const { googleClientId, googleClientSecret, allowedEmail, allowedEmails, publicUrl, lockToFirstUser } = req.body || {};
      if (!this.isGoogleConfigured() && (!googleClientId || !googleClientSecret)) {
        return res.status(400).json({ ok: false, error: 'Both Google Client ID and Client Secret are required.' });
      }
      const updated = this.updateConfig({
        googleClientId,
        googleClientSecret,
        allowedEmail,
        allowedEmails,
        publicUrl,
        lockToFirstUser,
      });
      return res.json({ ok: true, ...updated });
    });

    const handleRegister = (req, res) => {
      try {
        const { name, email, password, confirmPassword } = req.body || {};
        const user = this.registerUser({ name, email, password, confirmPassword });
        if (typeof onUserCreated === 'function') onUserCreated(user);
        this.setSessionCookie(res, req, user);
        return res.status(201).json({ ok: true, user, ...this.getPublicConfig(req) });
      } catch (err) {
        return res.status(err.statusCode || 400).json({ ok: false, error: err.message });
      }
    };

    const handleLogin = (req, res) => {
      const { email, password } = req.body || {};
      const user = this.authenticateLocalUser(email, password);
      if (!user) {
        return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
      }
      this.setSessionCookie(res, req, user);
      return res.json({ ok: true, user, ...this.getPublicConfig(req) });
    };

    router.post('/register', handleRegister);
    router.post('/login', handleLogin);
    router.post('/local/register', handleRegister);
    router.post('/local/login', handleLogin);

    router.get('/google', (req, res) => {
      if (!this.isGoogleConfigured()) {
        return res.redirect('/?auth_error=' + encodeURIComponent('Google OAuth is not configured yet.'));
      }
      const state = crypto.randomBytes(24).toString('hex');
      const origin = getRequestOrigin(req, this.config.publicUrl);
      const redirectUri = `${origin}/auth/google/callback`;

      const stateParts = [
        `${STATE_COOKIE}=${state}`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/',
        'Max-Age=600',
      ];
      if (isSecureRequest(req)) stateParts.push('Secure');
      res.setHeader('Set-Cookie', stateParts.join('; '));

      const params = new URLSearchParams({
        client_id: this.config.googleClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account',
        state,
      });
      return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    });

    router.get('/google/callback', async (req, res) => {
      const { code, state, error } = req.query;
      if (error) {
        return res.redirect('/?auth_error=' + encodeURIComponent(`Google sign-in canceled: ${error}`));
      }

      const cookies = parseCookies(req.headers.cookie || '');
      if (!state || !cookies[STATE_COOKIE] || state !== cookies[STATE_COOKIE]) {
        return res.redirect('/?auth_error=' + encodeURIComponent('Invalid OAuth state. Please try again.'));
      }

      if (!code || !this.isGoogleConfigured()) {
        return res.redirect('/?auth_error=' + encodeURIComponent('Missing authorization code.'));
      }

      try {
        const origin = getRequestOrigin(req, this.config.publicUrl);
        const redirectUri = `${origin}/auth/google/callback`;

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code: String(code),
            client_id: this.config.googleClientId,
            client_secret: this.config.googleClientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }),
        });

        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.access_token) {
          throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
        }

        const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const profile = await profileRes.json();
        if (!profileRes.ok || !profile.email || profile.email_verified === false) {
          throw new Error('Could not verify your Google email address.');
        }

        const email = String(profile.email).trim().toLowerCase();
        if (!this.isEmailAllowed(email)) {
          return res.redirect(
            '/?auth_error=' + encodeURIComponent(`Access denied for ${email}.`)
          );
        }

        const existedBefore = Boolean(this.getUserByEmail(email));
        const user = this.upsertGoogleUser({
          sub: profile.sub,
          email,
          name: profile.name || email.split('@')[0],
          picture: profile.picture || '',
        });
        if (!existedBefore && typeof onUserCreated === 'function') {
          onUserCreated(user);
        }

        this.setSessionCookie(res, req, user);
        return res.redirect('/');
      } catch (err) {
        return res.redirect('/?auth_error=' + encodeURIComponent(err.message));
      }
    });

    router.post('/logout', (req, res) => {
      const user = this.getSessionFromRequest(req);
      this.clearSessionCookie(res, req);
      if (typeof onLogout === 'function') onLogout(user);
      res.json({ ok: true });
    });

    return router;
  }
}
