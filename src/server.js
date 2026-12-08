import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { Store, parseTrainingSnippet } from './store.js';
import { generateHumanReply } from './ai/engine.js';
import { WhatsAppConnector } from './connectors/whatsapp.js';
import { InstagramConnector } from './connectors/instagram.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

export function createAppServer({ dataDir, port = 3847, autoConnectWhatsapp = false } = {}) {
  const store = new Store(dataDir);
  const resolvedDataDir = store.dataDir;

  const whatsapp = new WhatsAppConnector({ store, dataDir: resolvedDataDir });
  const instagram = new InstagramConnector({ store });

  const app = express();
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.static(PUBLIC_DIR));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (type, payload) => {
    const frame = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(frame);
      }
    }
  };

  const getFullState = () => ({
    ...store.getPublicState(),
    whatsappStatus: whatsapp.getStatus(),
    instagramStatus: instagram.getStatus(),
  });

  whatsapp.on('status', (status) => broadcast('whatsapp_status', status));
  whatsapp.on('message', (event) => broadcast('message', event));
  whatsapp.on('chat_update', (conv) => broadcast('chat_update', conv));
  whatsapp.on('contacts_sync', () => broadcast('state_sync', getFullState()));
  whatsapp.on('log', (entry) => broadcast('log', entry));

  instagram.on('status', (status) => broadcast('instagram_status', status));
  instagram.on('message', (event) => broadcast('message', event));
  instagram.on('log', (entry) => broadcast('log', entry));

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'init', payload: getFullState() }));
  });

  // Instagram Webhook Routes
  app.use('/api/instagram', instagram.createRouter());

  // State & Settings
  app.get('/api/state', (_req, res) => {
    res.json(getFullState());
  });

  app.post('/api/settings', (req, res) => {
    const settings = store.updateSettings(req.body || {});
    broadcast('state_sync', getFullState());
    res.json({ ok: true, settings });
  });

  app.post('/api/persona', (req, res) => {
    const persona = store.updatePersona(req.body || {});
    broadcast('state_sync', getFullState());
    res.json({ ok: true, persona });
  });

  app.post('/api/filters', (req, res) => {
    const filters = store.updateFilters(req.body || {});
    broadcast('state_sync', getFullState());
    res.json({ ok: true, filters });
  });

  app.post('/api/filters/toggle-friend', (req, res) => {
    const filters = store.toggleSelectedFriend(req.body || {});
    broadcast('state_sync', getFullState());
    res.json({ ok: true, filters });
  });

  // Training Examples
  app.post('/api/examples', (req, res) => {
    try {
      if (typeof req.body?.bulkText === 'string') {
        const pairs = parseTrainingSnippet(req.body.bulkText, store.state.persona.name);
        const added = pairs.map((p) => store.addExample(p));
        broadcast('state_sync', getFullState());
        return res.json({ ok: true, addedCount: added.length, examples: store.state.examples });
      }
      const item = store.addExample(req.body || {});
      broadcast('state_sync', getFullState());
      return res.json({ ok: true, item, examples: store.state.examples });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/examples/:id', (req, res) => {
    store.deleteExample(req.params.id);
    broadcast('state_sync', getFullState());
    res.json({ ok: true });
  });

  // Knowledge Base
  app.post('/api/knowledge', (req, res) => {
    try {
      const item = store.addKnowledge(req.body || {});
      broadcast('state_sync', getFullState());
      res.json({ ok: true, item, knowledge: store.state.knowledge });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/knowledge/:id', (req, res) => {
    store.deleteKnowledge(req.params.id);
    broadcast('state_sync', getFullState());
    res.json({ ok: true });
  });

  // WhatsApp Connect / Disconnect / Config
  app.post('/api/whatsapp/connect', async (req, res) => {
    const status = await whatsapp.connect({ forceFresh: Boolean(req.body?.forceFresh) });
    res.json({ ok: true, whatsappStatus: status });
  });

  app.post('/api/whatsapp/pairing-code', async (req, res) => {
    try {
      const pairingCode = await whatsapp.requestPairingCode(req.body?.phoneNumber);
      res.json({ ok: true, pairingCode, whatsappStatus: whatsapp.getStatus() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/whatsapp/disconnect', async (req, res) => {
    const unlink = Boolean(req.body?.unlink);
    const status = await whatsapp.disconnect(unlink);
    res.json({ ok: true, whatsappStatus: status });
  });

  app.post('/api/whatsapp/config', (req, res) => {
    const whatsappConfig = store.updateWhatsappConfig(req.body || {});
    broadcast('whatsapp_status', whatsapp.getStatus());
    res.json({ ok: true, whatsapp: whatsappConfig });
  });

  // Instagram Connect / Disconnect / Test
  app.post('/api/instagram/config', (req, res) => {
    const ig = store.updateInstagramConfig(req.body || {});
    const igStatus = instagram.getStatus();
    broadcast('instagram_status', igStatus);
    broadcast('state_sync', getFullState());
    res.json({ ok: true, instagram: ig, instagramStatus: igStatus });
  });

  app.post('/api/instagram/test-webhook', async (req, res) => {
    try {
      const senderId = String(req.body?.senderId || 'ig_friend_demo').trim();
      const friendName = String(req.body?.friendName || '@bestie_demo').trim();
      const text = String(req.body?.text || 'yoo u free tonight?').trim();
      const result = await instagram.handleIncomingEvent(senderId, text, {
        dryRun: true,
        displayNameOverride: friendName,
      });
      broadcast('state_sync', getFullState());
      res.json({ ok: true, result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Per-Chat Pause / Resume / Manual Send
  app.post('/api/chats/:platform/:chatId/pause', (req, res) => {
    const { platform, chatId } = req.params;
    const conv = store.setChatPaused(platform, decodeURIComponent(chatId), {
      paused: Boolean(req.body?.paused),
      minutes: req.body?.minutes ? Number(req.body.minutes) : null,
      reason: req.body?.paused ? 'Paused manually from dashboard' : '',
    });
    broadcast('chat_update', conv);
    broadcast('state_sync', getFullState());
    res.json({ ok: true, conversation: conv });
  });

  app.post('/api/chats/:platform/:chatId/send', async (req, res) => {
    try {
      const platform = req.params.platform;
      const chatId = decodeURIComponent(req.params.chatId);
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ ok: false, error: 'Message text is required.' });

      let event;
      if (platform === 'whatsapp') {
        event = await whatsapp.sendManualMessage(chatId, text);
      } else if (platform === 'instagram') {
        event = await instagram.sendManualMessage(chatId, text);
      } else {
        const resAppend = store.appendMessage(platform, chatId, chatId, 'me', text, { manual: true });
        event = resAppend.event;
        broadcast('message', event);
      }
      broadcast('state_sync', getFullState());
      res.json({ ok: true, event });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/chats/:platform/:chatId', (req, res) => {
    store.clearConversation(req.params.platform, decodeURIComponent(req.params.chatId));
    broadcast('state_sync', getFullState());
    res.json({ ok: true });
  });

  // Built-in Live Simulator ("Chat Like Me" Tester)
  app.post('/api/simulator/send', async (req, res) => {
    try {
      const friendName = String(req.body?.friendName || 'Sam (Friend)').trim();
      const chatId = `sim_${friendName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ ok: false, error: 'Text is required.' });

      store.appendMessage('simulator', chatId, friendName, 'friend', text);
      const result = await generateHumanReply({
        store,
        platform: 'simulator',
        chatId,
        friendName,
        incomingText: text,
      });

      for (const bubble of result.bubbles) {
        store.appendMessage('simulator', chatId, friendName, 'me', bubble, { auto: true });
      }
      broadcast('state_sync', getFullState());
      res.json({ ok: true, ...result, conversation: store.getConversation('simulator', chatId) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Test AI Provider connectivity
  app.post('/api/provider/test', async (_req, res) => {
    try {
      const result = await generateHumanReply({
        store,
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
    store,
    whatsapp,
    instagram,
    start: () =>
      new Promise((resolve) => {
        server.listen(port, () => {
          const addr = server.address();
          if (autoConnectWhatsapp && whatsapp.hasSavedSession()) {
            whatsapp.connect().catch(() => {});
          }
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      }),
    stop: async () => {
      await whatsapp.disconnect(false);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3847);
  const instance = createAppServer({ port, autoConnectWhatsapp: true });
  instance.start().then((actualPort) => {
    console.log(`\n  Personal AI Chat Twin running at http://localhost:${actualPort}\n`);
  });

  const shutdown = async () => {
    await instance.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
