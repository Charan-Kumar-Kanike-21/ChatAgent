import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} from '@whiskeysockets/baileys';
import { generateHumanReply } from '../ai/engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

export class WhatsAppConnector extends EventEmitter {
  constructor({ store, dataDir }) {
    super();
    this.store = store;
    this.authDir = path.join(dataDir, 'wa-auth');
    this.sock = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr_ready' | 'connected' | 'error'
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.user = null;
    this.lastError = null;
    this.manualDisconnect = false;
    this.botSentIds = new Set();
    this.pendingBuffers = new Map();
    this.reconnectTimer = null;
    this._saveCredsQueue = Promise.resolve();
  }

  hasSavedSession() {
    try {
      return fs.existsSync(path.join(this.authDir, 'creds.json'));
    } catch {
      return false;
    }
  }

  getStatus() {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      pairingCode: this.pairingCode,
      user: this.user,
      lastError: this.lastError,
      hasSavedSession: this.hasSavedSession(),
      autoReply: this.store.state.whatsapp.autoReply,
      replyToGroups: this.store.state.whatsapp.replyToGroups,
    };
  }

  _setStatus(status, extra = {}) {
    this.status = status;
    if (extra.qrDataUrl !== undefined) this.qrDataUrl = extra.qrDataUrl;
    if (extra.pairingCode !== undefined) this.pairingCode = extra.pairingCode;
    if (extra.user !== undefined) this.user = extra.user;
    if (extra.lastError !== undefined) this.lastError = extra.lastError;
    this.emit('status', this.getStatus());
  }

  async connect({ forceFresh = false, isReconnect = false } = {}) {
    if (forceFresh) {
      await this.disconnect(true);
    }
    if (!isReconnect && this.sock && (this.status === 'connecting' || this.status === 'connected' || this.status === 'qr_ready')) {
      return this.getStatus();
    }

    this.manualDisconnect = false;
    clearTimeout(this.reconnectTimer);
    fs.mkdirSync(this.authDir, { recursive: true });
    this._setStatus('connecting', { qrDataUrl: null, pairingCode: null, lastError: null });

    try {
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      let version;
      try {
        const fetched = await fetchLatestBaileysVersion();
        version = fetched.version;
      } catch {
        version = undefined;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.macOS('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 45_000,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', () => {
        this._saveCredsQueue = this._saveCredsQueue.then(() => saveCreds()).catch(() => {});
      });

      sock.ev.on('contacts.upsert', (contacts) => {
        this._ingestContacts(contacts);
      });
      sock.ev.on('contacts.update', (contacts) => {
        this._ingestContacts(contacts);
      });
      sock.ev.on('chats.upsert', (chats) => {
        const mapped = (chats || [])
          .filter((c) => c?.id && c.id !== 'status@broadcast')
          .map((c) => ({
            platform: 'whatsapp',
            chatId: c.id,
            displayName: c.name || c.subject || '',
            updatedAt: c.conversationTimestamp ? Number(c.conversationTimestamp) * 1000 : Date.now(),
          }));
        if (mapped.length) {
          this.store.upsertContacts(mapped);
          this.emit('contacts_sync');
        }
      });
      sock.ev.on('messaging-history.set', ({ contacts, chats }) => {
        if (contacts?.length) this._ingestContacts(contacts);
        if (chats?.length) {
          const mapped = chats
            .filter((c) => c?.id && c.id !== 'status@broadcast')
            .map((c) => ({
              platform: 'whatsapp',
              chatId: c.id,
              displayName: c.name || c.subject || '',
            }));
          if (mapped.length) {
            this.store.upsertContacts(mapped);
            this.emit('contacts_sync');
          }
        }
      });

      sock.ev.on('connection.update', async (update) => {
        if (this.sock !== sock) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const qrDataUrl = await QRCode.toDataURL(qr, {
              width: 340,
              margin: 4,
              errorCorrectionLevel: 'M',
              color: { dark: '#000000', light: '#ffffff' },
            });
            this._setStatus('qr_ready', { qrDataUrl, lastError: null });
          } catch (err) {
            this._setStatus('error', { lastError: `QR encode failed: ${err.message}` });
          }
        }

        if (connection === 'open') {
          const user = sock.user
            ? { id: sock.user.id, name: sock.user.name || sock.user.id.split(':')[0] }
            : null;
          this._setStatus('connected', { qrDataUrl: null, pairingCode: null, user, lastError: null });
          this.emit('log', { type: 'system', platform: 'whatsapp', text: `WhatsApp connected as ${user?.name || 'device'}` });
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut;
          const restartRequired = statusCode === DisconnectReason.restartRequired;
          this.sock = null;

          // Ensure any pending creds write completes before reconnecting/cleaning
          await this._saveCredsQueue;

          if (loggedOut) {
            this._wipeAuth();
            this._setStatus('disconnected', {
              qrDataUrl: null,
              pairingCode: null,
              user: null,
              lastError: 'Logged out from phone. Click Connect to scan a fresh QR.',
            });
            return;
          }

          if (this.manualDisconnect) {
            this._setStatus('disconnected', { qrDataUrl: null, pairingCode: null, user: null, lastError: null });
            return;
          }

          const delay = restartRequired ? 250 : 2000;
          this._setStatus('connecting', {
            qrDataUrl: null,
            lastError: restartRequired ? 'Pairing verified! Finalizing connection...' : `Reconnecting (code ${statusCode || 'net'})...`,
          });

          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (!this.manualDisconnect) {
              this.connect({ isReconnect: true }).catch(() => {});
            }
          }, delay);
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          await this._handleIncoming(msg).catch((err) => {
            this.emit('log', { type: 'error', platform: 'whatsapp', text: err.message });
          });
        }
      });
    } catch (err) {
      this.sock = null;
      this._setStatus('error', { lastError: err.message });
    }

    return this.getStatus();
  }

  async requestPairingCode(phoneNumber) {
    const digits = String(phoneNumber || '').replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      throw new Error('Enter a valid phone number with country code (e.g. 919876543210).');
    }

    if (this.status === 'connected') {
      throw new Error('WhatsApp is already connected.');
    }

    if (!this.sock || this.status === 'disconnected' || this.status === 'error') {
      await this.connect({ forceFresh: true });
    }

    // Wait up to 8s for socket to initialize and be ready for pairing code
    const startedAt = Date.now();
    while ((!this.sock || (this.status !== 'qr_ready' && this.status !== 'connecting')) && Date.now() - startedAt < 8000) {
      await sleep(200);
    }

    if (!this.sock) {
      throw new Error('Could not initialize WhatsApp socket.');
    }

    // Brief wait so noise handshake settles before requesting pairing code
    if (this.status === 'connecting') {
      await sleep(1200);
    }

    const code = await this.sock.requestPairingCode(digits);
    const formatted = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
    this._setStatus(this.status, { pairingCode: formatted, lastError: null });
    return formatted;
  }

  _ingestContacts(contacts) {
    const mapped = (contacts || [])
      .filter((c) => c?.id && c.id !== 'status@broadcast')
      .map((c) => ({
        platform: 'whatsapp',
        chatId: c.id,
        lid: c.lid || (String(c.id).endsWith('@lid') ? c.id : ''),
        displayName: c.notify || c.name || c.verifiedName || '',
        phone: c.phoneNumber ? String(c.phoneNumber).replace(/\D/g, '') : '',
      }));
    if (mapped.length) {
      this.store.upsertContacts(mapped);
      this.emit('contacts_sync');
    }
  }

  async resolveAndRegisterNumber(rawInput) {
    const digits = String(rawInput || '').replace(/\D/g, '');
    if (digits.length < 8 || !this.sock || this.status !== 'connected') return null;

    const candidates = [digits];
    // If user typed a 10-digit local number, also try owner's WhatsApp country code (e.g. 91)
    if (digits.length === 10 && this.user?.id) {
      const ownDigits = String(this.user.id).split('@')[0].split(':')[0].replace(/\D/g, '');
      if (ownDigits.length > 10) {
        const cc = ownDigits.slice(0, ownDigits.length - 10);
        candidates.unshift(`${cc}${digits}`);
      }
    }

    for (const candidate of candidates) {
      try {
        const res = await this.sock.onWhatsApp(candidate);
        const match = Array.isArray(res) ? res.find((r) => r?.exists && r?.jid) : null;
        if (match) {
          let lid = match.lid || '';
          if (!lid && this.sock?.signalRepository?.lidMapping?.getLIDForPN) {
            lid = (await this.sock.signalRepository.lidMapping.getLIDForPN(match.jid).catch(() => '')) || '';
          }
          const resolvedDigits = String(match.jid).split('@')[0].split(':')[0].replace(/\D/g, '');
          this.store.upsertContacts([
            {
              platform: 'whatsapp',
              chatId: match.jid,
              lid,
              phone: resolvedDigits || candidate,
            },
          ]);
          this.emit('contacts_sync');
          return { jid: match.jid, lid, phone: resolvedDigits || candidate };
        }
      } catch {
        // ignore lookup failure
      }
    }
    return null;
  }

  _wipeAuth() {
    try {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }

  async disconnect(unlink = false) {
    this.manualDisconnect = true;
    clearTimeout(this.reconnectTimer);
    for (const buf of this.pendingBuffers.values()) {
      clearTimeout(buf.timer);
    }
    this.pendingBuffers.clear();

    const sock = this.sock;
    this.sock = null;

    if (sock) {
      try {
        if (unlink) {
          await sock.logout();
        } else {
          sock.end(undefined);
        }
      } catch {
        // ignore close errors
      }
    }

    if (unlink) {
      this._wipeAuth();
    }

    this._setStatus('disconnected', { qrDataUrl: null, pairingCode: null, user: null, lastError: null });
    this.emit('log', {
      type: 'system',
      platform: 'whatsapp',
      text: unlink ? 'WhatsApp unlinked and session cleared.' : 'WhatsApp disconnected (session kept for quick reconnect).',
    });
    return this.getStatus();
  }

  async _resolveAltIds(jid, msg) {
    const altIds = [];
    if (msg?.key?.remoteJidAlt) altIds.push(msg.key.remoteJidAlt);
    if (msg?.key?.senderPn) altIds.push(msg.key.senderPn);
    if (msg?.key?.participantPn) altIds.push(msg.key.participantPn);
    if (jid.endsWith('@lid') && this.sock?.signalRepository?.lidMapping?.getPNForLID) {
      try {
        const pn = await this.sock.signalRepository.lidMapping.getPNForLID(jid);
        if (pn) {
          altIds.push(pn);
          const cleanPhone = String(pn).split('@')[0].split(':')[0].replace(/\D/g, '');
          if (cleanPhone) {
            this.store.upsertContacts([{ platform: 'whatsapp', chatId: jid, lid: jid, phone: cleanPhone }]);
          }
        }
      } catch {
        // ignore lid lookup error
      }
    }
    return [...new Set(altIds.filter(Boolean))];
  }

  async _handleIncoming(msg) {
    const jid = msg?.key?.remoteJid;
    if (!jid || jid === 'status@broadcast') return;

    const text = extractMessageText(msg);
    if (!text) return;

    const msgId = msg.key.id;
    const isGroup = jid.endsWith('@g.us');
    const altIds = await this._resolveAltIds(jid, msg);
    const existingConv = this.store.getConversation('whatsapp', jid);
    const existingContact = this.store.state.contacts?.[this.store.chatKey('whatsapp', jid)];
    const altContact = altIds
      .map((id) => this.store.state.contacts?.[this.store.chatKey('whatsapp', id)])
      .find((c) => c?.displayName);

    const savedName = existingConv?.displayName || existingContact?.displayName || altContact?.displayName || '';
    const isGenericSaved = !savedName || savedName.includes('@') || savedName.includes('∙');

    const displayName =
      msg.key.fromMe || isGroup
        ? savedName || jid.split('@')[0]
        : !isGenericSaved
          ? savedName
          : msg.pushName || savedName || jid.split('@')[0];

    if (msg.key.fromMe) {
      if (msgId && this.botSentIds.has(msgId)) {
        this.botSentIds.delete(msgId);
        return;
      }
      const { event } = this.store.appendMessage('whatsapp', jid, displayName, 'me', text, { manual: true });
      this.emit('message', event);

      const pauseMins = Number(this.store.state.persona.autoPauseOnManualReplyMinutes || 0);
      if (pauseMins > 0 && !isGroup) {
        this.store.setChatPaused('whatsapp', jid, {
          paused: true,
          minutes: pauseMins,
          reason: `Auto-paused (${pauseMins}m) because you replied manually`,
        });
        this.emit('chat_update', this.store.getConversation('whatsapp', jid));
      }
      return;
    }

    const { event } = this.store.appendMessage('whatsapp', jid, displayName, 'friend', text);
    this.emit('message', event);

    if (!this.store.state.settings.globalEnabled || !this.store.state.whatsapp.autoReply) {
      console.log(`[WA] Skipped auto-reply to ${displayName}: auto-reply is off.`);
      return;
    }
    if (isGroup && !this.store.state.whatsapp.replyToGroups) return;
    if (!this.store.isChatAllowed('whatsapp', jid, displayName, altIds)) {
      console.log(`[WA] Ignored ${displayName} (${jid}, alt=${altIds.join(',')}): not in selected friends.`);
      return;
    }
    if (this.store.isChatPaused('whatsapp', jid)) {
      console.log(`[WA] Skipped auto-reply to ${displayName} (${jid}): chat is paused.`);
      return;
    }

    console.log(`[WA] Queuing auto-reply for ${displayName} (${jid}): "${text}"`);

    const existing = this.pendingBuffers.get(jid);
    if (existing) {
      clearTimeout(existing.timer);
      existing.texts.push(text);
    } else {
      this.pendingBuffers.set(jid, { displayName, texts: [text], timer: null });
    }

    const buf = this.pendingBuffers.get(jid);
    const debounceMs = Number(this.store.state.persona.debounceMs ?? 1800);
    buf.timer = setTimeout(() => {
      this.pendingBuffers.delete(jid);
      this._processReply(jid, buf.displayName, buf.texts.join('\n')).catch((err) => {
        this.emit('log', { type: 'error', platform: 'whatsapp', text: `Reply failed for ${buf.displayName}: ${err.message}` });
      });
    }, debounceMs);
  }

  async _processReply(jid, displayName, combinedText) {
    if (!this.sock || this.status !== 'connected') return;
    if (!this.store.state.settings.globalEnabled || !this.store.state.whatsapp.autoReply) return;
    if (this.store.isChatPaused('whatsapp', jid)) return;

    const { bubbles, delayMs } = await generateHumanReply({
      store: this.store,
      platform: 'whatsapp',
      chatId: jid,
      friendName: displayName,
      incomingText: combinedText,
    });

    if (!bubbles.length) return;

    try {
      await this.sock.sendPresenceUpdate('composing', jid);
    } catch {
      // presence optional
    }

    await sleep(delayMs);

    if (!this.sock || this.status !== 'connected') return;
    if (!this.store.state.settings.globalEnabled || !this.store.state.whatsapp.autoReply) return;
    if (this.store.isChatPaused('whatsapp', jid)) return;

    for (let i = 0; i < bubbles.length; i++) {
      const bubble = bubbles[i];
      if (i > 0) {
        await sleep(700 + Math.random() * 700);
      }
      const sent = await this.sock.sendMessage(jid, { text: bubble });
      if (sent?.key?.id) {
        this.botSentIds.add(sent.key.id);
        setTimeout(() => this.botSentIds.delete(sent.key.id), 60_000);
      }
      const { event } = this.store.appendMessage('whatsapp', jid, displayName, 'me', bubble, { auto: true });
      this.emit('message', event);
    }

    try {
      await this.sock.sendPresenceUpdate('paused', jid);
    } catch {
      // ignore
    }
  }

  async sendManualMessage(jid, text) {
    if (!this.sock || this.status !== 'connected') {
      throw new Error('WhatsApp is not connected.');
    }
    const clean = String(text || '').trim();
    if (!clean) throw new Error('Message cannot be empty.');
    const sent = await this.sock.sendMessage(jid, { text: clean });
    if (sent?.key?.id) {
      this.botSentIds.add(sent.key.id);
      setTimeout(() => this.botSentIds.delete(sent.key.id), 60_000);
    }
    const conv = this.store.getConversation('whatsapp', jid);
    const { event } = this.store.appendMessage('whatsapp', jid, conv?.displayName || jid, 'me', clean, { manual: true });
    this.emit('message', event);
    return event;
  }
}
