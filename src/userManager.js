import fs from 'node:fs';
import path from 'node:path';
import { Store } from './store.js';
import { WhatsAppConnector } from './connectors/whatsapp.js';
import { InstagramConnector } from './connectors/instagram.js';

export class UserWorkspaceManager {
  constructor({ baseDataDir, auth, onWorkspaceEvent }) {
    this.baseDataDir = baseDataDir;
    this.auth = auth;
    this.onWorkspaceEvent = onWorkspaceEvent;
    this.workspaces = new Map();
  }

  _copyDirSync(src, dest) {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name);
      const d = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        this._copyDirSync(s, d);
      } else {
        fs.copyFileSync(s, d);
      }
    }
  }

  _maybeMigrateLegacyData(userDir) {
    const usersRoot = path.join(this.baseDataDir, 'users');
    const legacyStore = path.join(this.baseDataDir, 'store.json');
    const legacyAuth = path.join(this.baseDataDir, 'wa-auth');
    const targetStore = path.join(userDir, 'store.json');
    const targetAuth = path.join(userDir, 'wa-auth');

    if (fs.existsSync(targetStore)) return;
    // Only migrate legacy root data once, for the first user workspace
    const existingUsers = fs.existsSync(usersRoot) ? fs.readdirSync(usersRoot) : [];
    if (existingUsers.length > 1) return;

    if (fs.existsSync(legacyStore)) {
      fs.mkdirSync(userDir, { recursive: true });
      fs.copyFileSync(legacyStore, targetStore);
      fs.renameSync(legacyStore, `${legacyStore}.migrated`);
    }
    if (fs.existsSync(legacyAuth) && !fs.existsSync(targetAuth)) {
      this._copyDirSync(legacyAuth, targetAuth);
      fs.rmSync(legacyAuth, { recursive: true, force: true });
    }
  }

  getWorkspace(userId = 'default') {
    const cleanId = String(userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (this.workspaces.has(cleanId)) {
      return this.workspaces.get(cleanId);
    }

    const wsDataDir = cleanId === 'default'
      ? this.baseDataDir
      : path.join(this.baseDataDir, 'users', cleanId);

    fs.mkdirSync(wsDataDir, { recursive: true });
    if (cleanId !== 'default') {
      this._maybeMigrateLegacyData(wsDataDir);
    }

    const store = new Store(wsDataDir, {
      onSave: (state) => {
        if (this.auth?.db?.saveUserStore) {
          Promise.resolve(this.auth.db.saveUserStore(cleanId, state)).catch((err) => {
            console.warn('[Store] DB sync warning:', err?.message || err);
          });
        }
      },
    });
    const whatsapp = new WhatsAppConnector({ store, dataDir: store.dataDir });
    const instagram = new InstagramConnector({ store });

    const getFullState = () => ({
      ...store.getPublicState(),
      whatsappStatus: whatsapp.getStatus(),
      instagramStatus: instagram.getStatus(),
      authConfig: this.auth.getPublicConfig(),
    });

    const emit = (type, payload) => {
      if (typeof this.onWorkspaceEvent === 'function') {
        this.onWorkspaceEvent(cleanId, type, payload, getFullState);
      }
    };

    whatsapp.on('status', (status) => emit('whatsapp_status', status));
    whatsapp.on('message', (event) => emit('message', event));
    whatsapp.on('chat_update', (conv) => emit('chat_update', conv));
    whatsapp.on('contacts_sync', () => emit('state_sync', getFullState()));
    whatsapp.on('log', (entry) => emit('log', entry));

    instagram.on('status', (status) => emit('instagram_status', status));
    instagram.on('message', (event) => emit('message', event));
    instagram.on('log', (entry) => emit('log', entry));

    let hydrated = false;
    let hydratePromise = null;
    const ensureHydrated = async () => {
      if (hydrated) return wsObj;
      if (!hydratePromise) {
        hydratePromise = (async () => {
          try {
            if (this.auth?.db?.getUserStore) {
              const snap = await this.auth.db.getUserStore(cleanId);
              if (snap) {
                store.applySnapshot(snap);
              }
            }
            hydrated = true;
          } catch {
            // Fall back to local store.json snapshot
          }
        })();
      }
      await hydratePromise;
      return wsObj;
    };

    const wsObj = {
      userId: cleanId,
      store,
      whatsapp,
      instagram,
      getFullState,
      ensureHydrated,
    };

    this.workspaces.set(cleanId, wsObj);
    return wsObj;
  }

  async initAllWorkspaces() {
    const ids = new Set(['default', ...this.auth.listAllUserIds()]);
    for (const id of ids) {
      const ws = this.getWorkspace(id);
      await ws.ensureHydrated();
    }
  }

  autoConnectSavedSessions() {
    // Reconnect default workspace if present (no users yet)
    if (!this.auth.hasAnyUser()) {
      const def = this.getWorkspace('default');
      if (def.whatsapp.hasSavedSession()) {
        def.whatsapp.connect().catch(() => {});
      }
      return;
    }

    // Reconnect all registered users who have saved WhatsApp sessions
    for (const userId of this.auth.listAllUserIds()) {
      const ws = this.getWorkspace(userId);
      if (ws.whatsapp.hasSavedSession()) {
        ws.whatsapp.connect().catch(() => {});
      }
    }
  }

  async stopAll() {
    for (const ws of this.workspaces.values()) {
      await ws.whatsapp.disconnect(false);
    }
  }
}
