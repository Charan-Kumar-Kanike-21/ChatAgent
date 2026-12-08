import EventEmitter from 'node:events';
import crypto from 'node:crypto';
import express from 'express';
import { generateHumanReply } from '../ai/engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class InstagramConnector extends EventEmitter {
  constructor({ store }) {
    super();
    this.store = store;
    this.profileCache = new Map();
    this.pendingBuffers = new Map();
  }

  getStatus() {
    const ig = this.store.state.instagram;
    return {
      enabled: ig.enabled,
      verifyToken: ig.verifyToken,
      igAccountId: ig.igAccountId,
      hasPageAccessToken: Boolean(ig.pageAccessToken),
      hasAppSecret: Boolean(ig.appSecret),
      lastWebhookAt: ig.lastWebhookAt,
      status: !ig.enabled ? 'disconnected' : ig.pageAccessToken ? 'connected' : 'needs_token',
    };
  }

  _verifySignature(rawBody, signatureHeader) {
    const secret = this.store.state.instagram.appSecret;
    if (!secret) return true;
    if (!signatureHeader || !rawBody) return false;
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(signatureHeader);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async _resolveSenderName(senderId) {
    if (this.profileCache.has(senderId)) return this.profileCache.get(senderId);
    const token = this.store.state.instagram.pageAccessToken;
    if (!token) return `IG-${senderId.slice(-6)}`;
    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(senderId)}?fields=name,username&access_token=${encodeURIComponent(token)}`
      );
      if (res.ok) {
        const data = await res.json();
        const label = data.username ? `@${data.username}` : data.name || `IG-${senderId.slice(-6)}`;
        this.profileCache.set(senderId, label);
        return label;
      }
    } catch {
      // fallback cleanly
    }
    return `IG-${senderId.slice(-6)}`;
  }

  async _sendGraphMessage(recipientId, payload) {
    const token = this.store.state.instagram.pageAccessToken;
    if (!token) throw new Error('Instagram Page/User Access Token is missing.');

    const res = await fetch(
      `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: recipientId },
          ...payload,
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Instagram Graph API (${res.status}): ${errText.slice(0, 220)}`);
    }
    return res.json();
  }

  async handleIncomingEvent(senderId, text, { dryRun = false, displayNameOverride = '' } = {}) {
    const displayName = displayNameOverride || (await this._resolveSenderName(senderId));
    const { event } = this.store.appendMessage('instagram', senderId, displayName, 'friend', text);
    this.emit('message', event);

    if (!this.store.state.settings.globalEnabled || !this.store.state.instagram.enabled) {
      return { replied: false, reason: 'Instagram or global auto-reply is paused.' };
    }
    if (!this.store.isChatAllowed('instagram', senderId, displayName)) {
      return { replied: false, reason: 'Filtered out by friend allowlist/blocklist.' };
    }
    if (this.store.isChatPaused('instagram', senderId)) {
      return { replied: false, reason: 'Chat is paused.' };
    }

    if (dryRun) {
      const { bubbles, delayMs, provider } = await generateHumanReply({
        store: this.store,
        platform: 'instagram',
        chatId: senderId,
        friendName: displayName,
        incomingText: text,
      });
      for (const bubble of bubbles) {
        const { event: replyEvent } = this.store.appendMessage('instagram', senderId, displayName, 'me', bubble, {
          auto: true,
        });
        this.emit('message', replyEvent);
      }
      return { replied: true, bubbles, delayMs, provider, dryRun: true };
    }

    const existing = this.pendingBuffers.get(senderId);
    if (existing) {
      clearTimeout(existing.timer);
      existing.texts.push(text);
    } else {
      this.pendingBuffers.set(senderId, { displayName, texts: [text], timer: null });
    }

    const buf = this.pendingBuffers.get(senderId);
    const debounceMs = Number(this.store.state.persona.debounceMs ?? 1800);
    buf.timer = setTimeout(() => {
      this.pendingBuffers.delete(senderId);
      this._processReply(senderId, buf.displayName, buf.texts.join('\n')).catch((err) => {
        this.emit('log', { type: 'error', platform: 'instagram', text: `IG reply failed: ${err.message}` });
      });
    }, debounceMs);

    return { replied: 'queued' };
  }

  async _processReply(senderId, displayName, combinedText) {
    if (!this.store.state.settings.globalEnabled || !this.store.state.instagram.enabled) return;
    if (this.store.isChatPaused('instagram', senderId)) return;

    const { bubbles, delayMs } = await generateHumanReply({
      store: this.store,
      platform: 'instagram',
      chatId: senderId,
      friendName: displayName,
      incomingText: combinedText,
    });

    if (!bubbles.length) return;

    try {
      await this._sendGraphMessage(senderId, { sender_action: 'typing_on' });
    } catch {
      // typing indicator optional
    }

    await sleep(delayMs);

    if (!this.store.state.settings.globalEnabled || !this.store.state.instagram.enabled) return;
    if (this.store.isChatPaused('instagram', senderId)) return;

    for (let i = 0; i < bubbles.length; i++) {
      const bubble = bubbles[i];
      if (i > 0) await sleep(700 + Math.random() * 600);
      await this._sendGraphMessage(senderId, { message: { text: bubble } });
      const { event } = this.store.appendMessage('instagram', senderId, displayName, 'me', bubble, { auto: true });
      this.emit('message', event);
    }
  }

  async sendManualMessage(senderId, text) {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('Message cannot be empty.');
    await this._sendGraphMessage(senderId, { message: { text: clean } });
    const conv = this.store.getConversation('instagram', senderId);
    const { event } = this.store.appendMessage('instagram', senderId, conv?.displayName || senderId, 'me', clean, {
      manual: true,
    });
    this.emit('message', event);
    return event;
  }

  createRouter() {
    const router = express.Router();

    // Meta Webhook verification
    router.get('/webhook', (req, res) => {
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];

      if (mode === 'subscribe' && token === this.store.state.instagram.verifyToken) {
        this.store.updateInstagramConfig({ lastWebhookAt: new Date().toISOString() });
        this.emit('status', this.getStatus());
        return res.status(200).send(String(challenge || ''));
      }
      return res.sendStatus(403);
    });

    // Meta Webhook incoming DM events
    router.post('/webhook', async (req, res) => {
      if (!this._verifySignature(req.rawBody, req.headers['x-hub-signature-256'])) {
        return res.sendStatus(403);
      }

      const body = req.body;
      if (body?.object !== 'instagram' && body?.object !== 'page') {
        return res.sendStatus(200);
      }

      this.store.updateInstagramConfig({ lastWebhookAt: new Date().toISOString() });
      this.emit('status', this.getStatus());

      // Acknowledge Meta quickly (<5s) and process async
      res.sendStatus(200);

      for (const entry of body.entry || []) {
        for (const ev of entry.messaging || []) {
          const senderId = ev?.sender?.id;
          const text = ev?.message?.text;
          if (!senderId || !text) continue;
          if (ev.message?.is_echo) continue;
          if (this.store.state.instagram.igAccountId && senderId === this.store.state.instagram.igAccountId) continue;

          this.handleIncomingEvent(senderId, text).catch((err) => {
            this.emit('log', { type: 'error', platform: 'instagram', text: err.message });
          });
        }
      }
    });

    return router;
  }
}
