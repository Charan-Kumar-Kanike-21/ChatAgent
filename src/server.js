import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { AuthManager } from './auth.js';
import { UserWorkspaceManager } from './userManager.js';
import { parseTrainingSnippet } from './store.js';
import { generateHumanReply } from './ai/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const DEFAULT_DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '..', 'data');

export function createAppServer({ dataDir = DEFAULT_DATA_DIR, port = 3847, autoConnectWhatsapp = false, requireAuth = 'auto' } = {}) {
  const auth = new AuthManager(dataDir);
  const wss = new WebSocketServer({ noServer: true });

  const broadcastToUser = (userId, type, payload) => {
    const frame = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === 1 && client.userId === userId) {
        client.send(frame);
      }
    }
  };

  const manager = new UserWorkspaceManager({
    baseDataDir: dataDir,
    auth,
    onWorkspaceEvent: (userId, type, payload) => {
      broadcastToUser(userId, type, payload);
    },
  });

  // Initialize default workspace for single-user / test compatibility
  const defaultWs = manager.getWorkspace('default');

  let initPromise = null;
  const ensureReady = async () => {
    if (!initPromise) {
      initPromise = (async () => {
        await auth.init();
        await manager.initAllWorkspaces();
      })();
    }
    await initPromise;
  };

  const isAuthRequired = () => (requireAuth === 'auto' ? auth.isAuthActive() : Boolean(requireAuth));

  const getWsForReq = async (req) => {
    await ensureReady();
    const userId = req?.authUser?.userId || req?.authUser?.sub;
    let wsObj;
    if (userId) {
      wsObj = manager.getWorkspace(userId);
    } else {
      const allUsers = auth.listAllUserIds();
      wsObj = allUsers.length > 0 && isAuthRequired()
        ? manager.getWorkspace(allUsers[0])
        : defaultWs;
    }
    await wsObj.ensureHydrated();
    return wsObj;
  };

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.static(PUBLIC_DIR));

  // Cloud & UptimeRobot health checks (supports both GET and HEAD)
  const handleHealth = (_req, res) => {
    res.status(200).json({ ok: true, uptime: Math.round(process.uptime()), timestamp: Date.now() });
  };
  app.get('/healthz', handleHealth);
  app.head('/healthz', (_req, res) => res.sendStatus(200));
  app.get('/ping', handleHealth);
  app.head('/ping', (_req, res) => res.sendStatus(200));

  const server = http.createServer(app);

  server.on('upgrade', async (req, socket, head) => {
    try {
      await ensureReady();
      const urlPath = (req.url || '').split('?')[0];
      if (urlPath !== '/ws') {
        socket.destroy();
        return;
      }
      const session = auth.getSessionFromRequest(req);
      if (isAuthRequired() && !session) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      req.authUser = session;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, req) => {
    try {
      const workspace = await getWsForReq(req);
      ws.userId = workspace.userId;
      ws.send(JSON.stringify({ type: 'init', payload: workspace.getFullState() }));
    } catch {
      ws.close();
    }
  });

  // Ensure DB & workspaces are ready before handling auth/API routes
  app.use(['/auth', '/api'], async (_req, _res, next) => {
    try {
      await ensureReady();
      return next();
    } catch (err) {
      return next(err);
    }
  });

  // Auth Routes (public)
  app.use(
    '/auth',
    auth.createRouter({
      onUserCreated: async (user) => {
        const wsObj = manager.getWorkspace(user.id);
        await wsObj.ensureHydrated();
      },
      onLogout: (user) => {
        const uid = user?.userId || user?.sub;
        for (const client of wss.clients) {
          if (!uid || client.userId === uid) {
            try {
              client.close(4001, 'Logged out');
            } catch {
              // ignore
            }
          }
        }
      },
    })
  );

  // Per-user public Meta Webhook route: /api/instagram/u/:userId/webhook
  app.use('/api/instagram/u/:userId', async (req, res, next) => {
    const wsObj = manager.getWorkspace(req.params.userId);
    await wsObj.ensureHydrated();
    return wsObj.instagram.createRouter()(req, res, next);
  });

  // Instagram Routes (webhook is verified by Meta token/signature; OAuth & management require user session)
  app.use('/api/instagram', async (req, res, next) => {
    if (req.path === '/webhook') {
      const targetUserId = auth.listAllUserIds()[0] || 'default';
      const wsObj = manager.getWorkspace(targetUserId);
      await wsObj.ensureHydrated();
      return wsObj.instagram.createRouter()(req, res, next);
    }
    if (isAuthRequired()) {
      const user = auth.getSessionFromRequest(req);
      if (!user) return res.status(401).json({ ok: false, error: 'Authentication required' });
      req.authUser = user;
    }
    const wsObj = await getWsForReq(req);
    return wsObj.instagram.createRouter()(req, res, next);
  });

  // Protect all remaining /api/* routes
  app.use('/api', async (req, res, next) => {
    if (isAuthRequired()) {
      const user = auth.getSessionFromRequest(req);
      if (!user) return res.status(401).json({ ok: false, error: 'Authentication required' });
      req.authUser = user;
    }
    req.workspace = await getWsForReq(req);
    return next();
  });

  // State & Settings
  app.get('/api/state', async (req, res) => {
    const wsObj = req.workspace;
    const state = wsObj.getFullState();
    state.instagramWebhookUrl = wsObj.userId !== 'default'
      ? `/api/instagram/u/${wsObj.userId}/webhook`
      : '/api/instagram/webhook';
    state.isAdmin = req.authUser ? await auth.isAdmin(req.authUser) : false;
    state.isPrimaryAdmin = req.authUser ? auth.isPrimaryAdmin(req.authUser) : false;
    res.json(state);
  });

  // Admin Database & User Usage Overview (Admin/Owner Only)
  app.get('/api/admin/overview', async (req, res) => {
    if (isAuthRequired() && !(await auth.isAdmin(req.authUser))) {
      return res.status(403).json({ ok: false, error: 'Admin access required.' });
    }
    const dbUsers = await auth.listUsersForAdmin();
    let activeWhatsapp = 0;
    let activeInstagram = 0;
    let totalChats = 0;
    let totalMessages = 0;

    const users = [];
    for (const u of dbUsers) {
      const uWs = manager.getWorkspace(u.id);
      await uWs.ensureHydrated();
      const waStatus = uWs.whatsapp.getStatus().status;
      const igStatus = uWs.instagram.getStatus().status;
      const convs = Object.values(uWs.store.state.conversations || {});
      const chatsCount = convs.filter((c) => c.platform !== 'simulator').length;
      const messagesCount = convs.reduce((sum, c) => sum + (c.messages?.length || 0), 0);

      if (waStatus === 'connected') activeWhatsapp += 1;
      if (igStatus === 'connected') activeInstagram += 1;
      totalChats += chatsCount;
      totalMessages += messagesCount;

      users.push({
        ...u,
        whatsappStatus: waStatus,
        instagramStatus: igStatus,
        selectedFriendsCount: (uWs.store.state.filters?.allowlist || []).length,
        chatsCount,
        messagesCount,
      });
    }

    return res.json({
      ok: true,
      dbPath: auth.dbPath,
      isPrimaryAdmin: auth.isPrimaryAdmin(req.authUser),
      grantedAdmins: auth.listGrantedAdminEmails(),
      totalUsers: users.length,
      activeWhatsapp,
      activeInstagram,
      totalChats,
      totalMessages,
      users,
    });
  });

  // Grant or revoke admin role by email (Strictly only kanikecharankumar21@gmail.com)
  app.post('/api/admin/admins', async (req, res) => {
    try {
      const { email, action = 'grant' } = req.body || {};
      const result =
        action === 'revoke'
          ? await auth.revokeAdminByEmail(email, req.authUser)
          : await auth.grantAdminByEmail(email, req.authUser);
      res.json({ ok: true, ...result, grantedAdmins: auth.listGrantedAdminEmails() });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/settings', (req, res) => {
    const wsObj = req.workspace;
    const settings = wsObj.store.updateSettings(req.body || {});
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, settings });
  });

  app.post('/api/persona', (req, res) => {
    const wsObj = req.workspace;
    const persona = wsObj.store.updatePersona(req.body || {});
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, persona });
  });

  app.post('/api/filters', async (req, res) => {
    const wsObj = req.workspace;
    const filters = wsObj.store.updateFilters(req.body || {});
    if (Array.isArray(req.body?.allowlist)) {
      for (const entry of req.body.allowlist) {
        if (/\d{8,}/.test(String(entry))) {
          await wsObj.whatsapp.resolveAndRegisterNumber(entry).catch(() => {});
        }
      }
    }
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, filters });
  });

  app.post('/api/filters/toggle-friend', async (req, res) => {
    const wsObj = req.workspace;
    const filters = wsObj.store.toggleSelectedFriend(req.body || {});
    const target = req.body?.identifier || req.body?.chatId;
    if (req.body?.enabled && target && /\d{8,}/.test(String(target))) {
      await wsObj.whatsapp.resolveAndRegisterNumber(target).catch(() => {});
    }
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, filters });
  });

  // Training Examples
  app.post('/api/examples', (req, res) => {
    const wsObj = req.workspace;
    try {
      if (typeof req.body?.bulkText === 'string') {
        const pairs = parseTrainingSnippet(req.body.bulkText, wsObj.store.state.persona.name);
        const added = pairs.map((p) => wsObj.store.addExample(p));
        broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
        return res.json({ ok: true, addedCount: added.length, examples: wsObj.store.state.examples });
      }
      const item = wsObj.store.addExample(req.body || {});
      broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
      return res.json({ ok: true, item, examples: wsObj.store.state.examples });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/examples/:id', (req, res) => {
    const wsObj = req.workspace;
    wsObj.store.deleteExample(req.params.id);
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true });
  });

  // Knowledge Base
  app.post('/api/knowledge', (req, res) => {
    const wsObj = req.workspace;
    try {
      const item = wsObj.store.addKnowledge(req.body || {});
      broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
      res.json({ ok: true, item, knowledge: wsObj.store.state.knowledge });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/knowledge/:id', (req, res) => {
    const wsObj = req.workspace;
    wsObj.store.deleteKnowledge(req.params.id);
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true });
  });

  // WhatsApp Connect / Disconnect / Config
  app.post('/api/whatsapp/connect', async (req, res) => {
    const wsObj = req.workspace;
    const status = await wsObj.whatsapp.connect({ forceFresh: Boolean(req.body?.forceFresh) });
    res.json({ ok: true, whatsappStatus: status });
  });

  app.post('/api/whatsapp/pairing-code', async (req, res) => {
    const wsObj = req.workspace;
    try {
      const pairingCode = await wsObj.whatsapp.requestPairingCode(req.body?.phoneNumber);
      res.json({ ok: true, pairingCode, whatsappStatus: wsObj.whatsapp.getStatus() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/whatsapp/disconnect', async (req, res) => {
    const wsObj = req.workspace;
    const unlink = Boolean(req.body?.unlink);
    const status = await wsObj.whatsapp.disconnect(unlink);
    res.json({ ok: true, whatsappStatus: status });
  });

  app.post('/api/whatsapp/config', (req, res) => {
    const wsObj = req.workspace;
    const whatsappConfig = wsObj.store.updateWhatsappConfig(req.body || {});
    broadcastToUser(wsObj.userId, 'whatsapp_status', wsObj.whatsapp.getStatus());
    res.json({ ok: true, whatsapp: whatsappConfig });
  });

  // Instagram Config / Test
  app.post('/api/instagram/config', (req, res) => {
    const wsObj = req.workspace;
    const ig = wsObj.store.updateInstagramConfig(req.body || {});
    const igStatus = wsObj.instagram.getStatus();
    broadcastToUser(wsObj.userId, 'instagram_status', igStatus);
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, instagram: ig, instagramStatus: igStatus });
  });

  app.post('/api/instagram/test-webhook', async (req, res) => {
    const wsObj = req.workspace;
    try {
      const senderId = String(req.body?.senderId || 'ig_friend_demo').trim();
      const friendName = String(req.body?.friendName || '@bestie_demo').trim();
      const text = String(req.body?.text || 'yoo u free tonight?').trim();
      const result = await wsObj.instagram.handleIncomingEvent(senderId, text, {
        dryRun: true,
        displayNameOverride: friendName,
      });
      broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
      res.json({ ok: true, result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Per-Chat Pause / Resume / Manual Send
  app.post('/api/chats/:platform/:chatId/pause', (req, res) => {
    const wsObj = req.workspace;
    const { platform, chatId } = req.params;
    const conv = wsObj.store.setChatPaused(platform, decodeURIComponent(chatId), {
      paused: Boolean(req.body?.paused),
      minutes: req.body?.minutes ? Number(req.body.minutes) : null,
      reason: req.body?.paused ? 'Paused manually from dashboard' : '',
    });
    broadcastToUser(wsObj.userId, 'chat_update', conv);
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true, conversation: conv });
  });

  app.post('/api/chats/:platform/:chatId/send', async (req, res) => {
    const wsObj = req.workspace;
    try {
      const platform = req.params.platform;
      const chatId = decodeURIComponent(req.params.chatId);
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ ok: false, error: 'Message text is required.' });

      let event;
      if (platform === 'whatsapp') {
        event = await wsObj.whatsapp.sendManualMessage(chatId, text);
      } else if (platform === 'instagram') {
        event = await wsObj.instagram.sendManualMessage(chatId, text);
      } else {
        const resAppend = wsObj.store.appendMessage(platform, chatId, chatId, 'me', text, { manual: true });
        event = resAppend.event;
        broadcastToUser(wsObj.userId, 'message', event);
      }
      broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
      res.json({ ok: true, event });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/contacts', (req, res) => {
    const wsObj = req.workspace;
    wsObj.store.clearContacts();
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true });
  });

  app.delete('/api/chats', (req, res) => {
    const wsObj = req.workspace;
    wsObj.store.clearAllConversations();
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true });
  });

  app.delete('/api/chats/:platform/:chatId', (req, res) => {
    const wsObj = req.workspace;
    wsObj.store.clearConversation(req.params.platform, decodeURIComponent(req.params.chatId));
    broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
    res.json({ ok: true });
  });

  // Live Simulator
  app.post('/api/simulator/send', async (req, res) => {
    const wsObj = req.workspace;
    try {
      const friendName = String(req.body?.friendName || 'Sam (Friend)').trim();
      const chatId = `sim_${friendName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ ok: false, error: 'Text is required.' });

      wsObj.store.appendMessage('simulator', chatId, friendName, 'friend', text);
      const result = await generateHumanReply({
        store: wsObj.store,
        platform: 'simulator',
        chatId,
        friendName,
        incomingText: text,
      });

      for (const bubble of result.bubbles) {
        wsObj.store.appendMessage('simulator', chatId, friendName, 'me', bubble, { auto: true });
      }
      broadcastToUser(wsObj.userId, 'state_sync', wsObj.getFullState());
      res.json({ ok: true, ...result, conversation: wsObj.store.getConversation('simulator', chatId) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Test AI Provider connectivity
  app.post('/api/provider/test', async (req, res) => {
    const wsObj = req.workspace;
    try {
      const result = await generateHumanReply({
        store: wsObj.store,
        platform: 'simulator',
        chatId: '__provider_ping__',
        friendName: 'Tester',
        incomingText: 'yo whats up?',
      });
      res.json({ ok: true, provider: result.provider, sample: result.bubbles });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return {
    app,
    server,
    auth,
    manager,
    store: defaultWs.store,
    whatsapp: defaultWs.whatsapp,
    instagram: defaultWs.instagram,
    start: async () => {
      await ensureReady();
      return new Promise((resolve) => {
        server.listen(port, () => {
          const addr = server.address();
          if (autoConnectWhatsapp) {
            manager.autoConnectSavedSessions();
          }
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    stop: async () => {
      await manager.stopAll();
      await auth.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3847);
  const instance = createAppServer({ port, autoConnectWhatsapp: true });
  instance.start().then((actualPort) => {
    console.log(`\n  ChatAgent running at http://localhost:${actualPort}\n`);
  });

  const shutdown = async () => {
    await instance.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
