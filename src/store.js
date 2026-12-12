import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '..', 'data');

export function createDefaultState() {
  return {
    settings: {
      globalEnabled: true,
      provider: 'demo', // 'gemini' | 'openai' | 'ollama' | 'demo'
      geminiApiKey: '',
      geminiModel: 'gemini-2.5-flash',
      openaiApiKey: '',
      openaiBaseUrl: 'https://api.openai.com/v1',
      openaiModel: 'gpt-4o-mini',
      ollamaUrl: 'http://localhost:11434',
      ollamaModel: 'llama3.2',
    },
    persona: {
      name: 'Charan',
      bio: 'Friendly student/developer replying to friends on WhatsApp and Instagram.',
      styleNotes:
        'Reply accurately and directly to the friend’s exact message like a normal human friend. Understand English, Hindi/Hinglish, Telugu/Tenglish, and texting shortcuts. Keep replies concise and natural.',
      tone: 'casual',
      languageHint: 'Match the friend’s language and script naturally (English, Hindi/Hinglish, or Telugu/Tenglish).',
      emojiLevel: 'light', // 'none' | 'light' | 'normal'
      lowercaseMode: false,
      maxReplyLength: 'short', // 'short' | 'medium'
      splitMessages: false,
      minDelaySec: 1.0,
      maxDelaySec: 3.5,
      autoPauseOnManualReplyMinutes: 0,
      debounceMs: 1800,
    },
    examples: [
      {
        id: 'ex-en-1',
        friend: 'wyd rn?',
        reply: 'Just chilling at home and getting some stuff done. Wbu?',
        tag: 'english-shortcut',
      },
      {
        id: 'ex-hi-1',
        friend: 'kkrh bhai',
        reply: 'Bas ghar pe hu yaar, thoda kaam kar raha tha. Tu bata?',
        tag: 'hindi-shortcut',
      },
      {
        id: 'ex-te-1',
        friend: 'em chstnv ra',
        reply: 'Em ledu ra, intlo ne unna. Nuvvu em chesthunnav?',
        tag: 'telugu-shortcut',
      },
      {
        id: 'ex-te-2',
        friend: 'tinnava?',
        reply: 'Ha thinna ra, nuvvu thinnava?',
        tag: 'telugu',
      },
    ],
    knowledge: [
      {
        id: 'kb-1',
        title: 'Current status',
        content: 'If friends ask what I am doing, say I am at home chilling or working on a small coding project.',
        createdAt: new Date().toISOString(),
      },
    ],
    filters: {
      mode: 'allowlist', // 'allowlist' (only selected friends!) | 'blocklist' | 'all'
      allowlist: [],
      blocklist: [],
    },
    whatsapp: {
      autoReply: true,
      replyToGroups: false,
    },
    instagram: {
      enabled: false,
      verifyToken: `ig_${crypto.randomBytes(8).toString('hex')}`,
      pageAccessToken: '',
      igAccountId: '',
      igUsername: '',
      metaAppId: '',
      appSecret: '',
      lastWebhookAt: null,
    },
    contacts: {}, // keyed by `${platform}:${chatId}` -> { platform, chatId, displayName, phone, isGroup, updatedAt }
    conversations: {},
    activityLog: [],
  };
}

function maskSecret(val) {
  if (!val || typeof val !== 'string') return '';
  if (val.length <= 6) return '••••••';
  return `••••${val.slice(-4)}`;
}

function mergeDeep(target, source) {
  const out = { ...target };
  for (const [k, v] of Object.entries(source || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' && !Array.isArray(target[k])) {
      out[k] = mergeDeep(target[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stripJidDevice(val) {
  return String(val || '').split('@')[0].split(':')[0];
}

function normalizeDigits(str) {
  return stripJidDevice(str).replace(/\D/g, '');
}

function phonesMatch(a, b) {
  if (!a || !b || a.length < 6 || b.length < 6) return false;
  if (a === b || a.endsWith(b) || b.endsWith(a)) return true;
  if (a.length >= 10 && b.length >= 10 && a.slice(-10) === b.slice(-10)) return true;
  return false;
}

export class Store {
  constructor(dataDir = DEFAULT_DATA_DIR, { onSave = null } = {}) {
    this.dataDir = dataDir;
    this.filePath = path.join(this.dataDir, 'store.json');
    this.state = createDefaultState();
    this._writeQueue = Promise.resolve();
    this._onSave = onSave;
    this.load();
  }

  applySnapshot(parsed) {
    if (parsed && typeof parsed === 'object') {
      this.state = mergeDeep(createDefaultState(), parsed);
      this.saveSync({ skipRemote: true });
    }
  }

  load() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      this.saveSync({ skipRemote: true });
      return;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      this.state = mergeDeep(createDefaultState(), parsed);
    } catch {
      const backupPath = `${this.filePath}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(this.filePath, backupPath);
      } catch {
        // ignore backup failure
      }
      this.state = createDefaultState();
      this.saveSync({ skipRemote: true });
    }
  }

  saveSync({ skipRemote = false } = {}) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
    if (!skipRemote && typeof this._onSave === 'function') {
      Promise.resolve(this._onSave(this.state)).catch(() => {});
    }
  }

  save() {
    this._writeQueue = this._writeQueue
      .then(() => {
        this.saveSync();
      })
      .catch(() => {});
    return this._writeQueue;
  }

  getPublicState() {
    const s = this.state;
    const conversations = Object.values(s.conversations)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 60)
      .map((c) => ({
        ...c,
        isAllowed: this.isChatAllowed(c.platform, c.chatId, c.displayName),
      }));

    const contacts = Object.values(s.contacts || {})
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 120)
      .map((c) => ({
        ...c,
        isAllowed: this.isChatAllowed(c.platform, c.chatId, c.displayName),
      }));

    return {
      settings: {
        globalEnabled: s.settings.globalEnabled,
        provider: s.settings.provider,
        geminiModel: s.settings.geminiModel,
        hasGeminiKey: Boolean(s.settings.geminiApiKey),
        geminiKeyPreview: maskSecret(s.settings.geminiApiKey),
        openaiBaseUrl: s.settings.openaiBaseUrl,
        openaiModel: s.settings.openaiModel,
        hasOpenaiKey: Boolean(s.settings.openaiApiKey),
        openaiKeyPreview: maskSecret(s.settings.openaiApiKey),
        ollamaUrl: s.settings.ollamaUrl,
        ollamaModel: s.settings.ollamaModel,
      },
      persona: s.persona,
      examples: s.examples,
      knowledge: s.knowledge,
      filters: s.filters,
      whatsapp: s.whatsapp,
      instagram: {
        enabled: s.instagram.enabled,
        verifyToken: s.instagram.verifyToken,
        igAccountId: s.instagram.igAccountId,
        igUsername: s.instagram.igUsername || '',
        hasMetaAppId: Boolean(s.instagram.metaAppId),
        metaAppId: s.instagram.metaAppId || '',
        hasPageAccessToken: Boolean(s.instagram.pageAccessToken),
        pageAccessTokenPreview: maskSecret(s.instagram.pageAccessToken),
        hasAppSecret: Boolean(s.instagram.appSecret),
        lastWebhookAt: s.instagram.lastWebhookAt,
      },
      contacts,
      conversations,
      activityLog: s.activityLog.slice(0, 60),
    };
  }

  updateSettings(patch) {
    const allowed = [
      'globalEnabled',
      'provider',
      'geminiModel',
      'openaiBaseUrl',
      'openaiModel',
      'ollamaUrl',
      'ollamaModel',
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        this.state.settings[key] = patch[key];
      }
    }
    if (typeof patch.geminiApiKey === 'string' && patch.geminiApiKey.trim() !== '') {
      this.state.settings.geminiApiKey = patch.geminiApiKey.trim();
    } else if (patch.clearGeminiKey) {
      this.state.settings.geminiApiKey = '';
    }
    if (typeof patch.openaiApiKey === 'string' && patch.openaiApiKey.trim() !== '') {
      this.state.settings.openaiApiKey = patch.openaiApiKey.trim();
    } else if (patch.clearOpenaiKey) {
      this.state.settings.openaiApiKey = '';
    }
    this.save();
    return this.getPublicState().settings;
  }

  updatePersona(patch) {
    this.state.persona = { ...this.state.persona, ...patch };
    this.save();
    return this.state.persona;
  }

  updateFilters(patch) {
    if (patch.mode && ['all', 'allowlist', 'blocklist'].includes(patch.mode)) {
      this.state.filters.mode = patch.mode;
    }
    if (Array.isArray(patch.allowlist)) {
      this.state.filters.allowlist = [...new Set(patch.allowlist.map((x) => String(x).trim()).filter(Boolean))];
    }
    if (Array.isArray(patch.blocklist)) {
      this.state.filters.blocklist = [...new Set(patch.blocklist.map((x) => String(x).trim()).filter(Boolean))];
    }
    this.save();
    return this.state.filters;
  }

  toggleSelectedFriend({ identifier, chatId, displayName, enabled }) {
    const cleanId = String(chatId || '').trim();
    const cleanName = String(displayName || '').trim();
    const primary = String(identifier || cleanId || cleanName).trim();
    if (!primary) return this.state.filters;

    // Ensure allowlist mode when user explicitly toggles selected friends on
    if (enabled && this.state.filters.mode !== 'allowlist') {
      this.state.filters.mode = 'allowlist';
    }

    const candidates = new Set(
      [primary, cleanId, cleanId.split('@')[0], cleanName]
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );

    if (enabled) {
      const already = this.state.filters.allowlist.some((e) => candidates.has(e.toLowerCase()));
      if (!already) {
        this.state.filters.allowlist.push(primary);
      }
      // Clear any active pause on matching conversations or the explicit chatId when user enables AI for a friend
      for (const conv of Object.values(this.state.conversations || {})) {
        if ((cleanId && conv.chatId === cleanId) || this.isChatAllowed(conv.platform, conv.chatId, conv.displayName)) {
          conv.manuallyPaused = false;
          conv.pausedUntil = null;
          conv.pauseReason = '';
        }
      }
    } else {
      this.state.filters.allowlist = this.state.filters.allowlist.filter((entry) => {
        const low = entry.toLowerCase();
        const digits = normalizeDigits(entry);
        const chatDigits = normalizeDigits(cleanId.split('@')[0]);
        if (candidates.has(low)) return false;
        if (digits.length >= 6 && chatDigits.length >= 6 && (chatDigits.endsWith(digits) || digits.endsWith(chatDigits))) {
          return false;
        }
        return true;
      });
    }

    this.save();
    return this.state.filters;
  }

  upsertContacts(list = []) {
    if (!Array.isArray(list) || !list.length) return;
    if (!this.state.contacts) this.state.contacts = {};
    const now = Date.now();
    for (const item of list) {
      if (!item?.chatId || item.chatId === 'status@broadcast') continue;
      const platform = item.platform || 'whatsapp';
      const key = this.chatKey(platform, item.chatId);
      const prev = this.state.contacts[key] || {};
      const phone =
        normalizeDigits(item.phone) ||
        prev.phone ||
        (String(item.chatId).includes('@s.whatsapp.net') ? normalizeDigits(item.chatId) : '');
      const lid = item.lid || prev.lid || (String(item.chatId).endsWith('@lid') ? item.chatId : '');
      const displayName = item.displayName || prev.displayName || phone || item.chatId;
      this.state.contacts[key] = {
        key,
        platform,
        chatId: item.chatId,
        lid,
        displayName,
        phone,
        isGroup: Boolean(item.isGroup || String(item.chatId).endsWith('@g.us')),
        updatedAt: item.updatedAt || prev.updatedAt || now,
      };
    }
    this.save();
  }

  updateWhatsappConfig(patch) {
    this.state.whatsapp = { ...this.state.whatsapp, ...patch };
    this.save();
    return this.state.whatsapp;
  }

  updateInstagramConfig(patch) {
    const allowed = ['enabled', 'verifyToken', 'igAccountId', 'igUsername', 'metaAppId', 'lastWebhookAt'];
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        this.state.instagram[key] = patch[key];
      }
    }
    if (typeof patch.pageAccessToken === 'string' && patch.pageAccessToken.trim() !== '') {
      this.state.instagram.pageAccessToken = patch.pageAccessToken.trim();
    } else if (patch.clearPageAccessToken) {
      this.state.instagram.pageAccessToken = '';
    }
    if (typeof patch.appSecret === 'string' && patch.appSecret.trim() !== '') {
      this.state.instagram.appSecret = patch.appSecret.trim();
    } else if (patch.clearAppSecret) {
      this.state.instagram.appSecret = '';
    }
    this.save();
    return this.getPublicState().instagram;
  }

  addExample({ friend, reply, tag = 'general' }) {
    const item = {
      id: `ex-${crypto.randomBytes(4).toString('hex')}`,
      friend: String(friend || '').trim(),
      reply: String(reply || '').trim(),
      tag: String(tag || 'general').trim(),
    };
    if (!item.friend || !item.reply) {
      throw new Error('Both friend message and your reply are required.');
    }
    this.state.examples.unshift(item);
    this.save();
    return item;
  }

  deleteExample(id) {
    this.state.examples = this.state.examples.filter((e) => e.id !== id);
    this.save();
  }

  addKnowledge({ title, content }) {
    const item = {
      id: `kb-${crypto.randomBytes(4).toString('hex')}`,
      title: String(title || 'Note').trim(),
      content: String(content || '').trim(),
      createdAt: new Date().toISOString(),
    };
    if (!item.content) {
      throw new Error('Knowledge content is required.');
    }
    this.state.knowledge.unshift(item);
    this.save();
    return item;
  }

  deleteKnowledge(id) {
    this.state.knowledge = this.state.knowledge.filter((k) => k.id !== id);
    this.save();
  }

  chatKey(platform, chatId) {
    return `${platform}:${chatId}`;
  }

  isChatAllowed(platform, chatId, displayName = '', altIds = []) {
    const { mode, allowlist, blocklist } = this.state.filters;
    const rawId = String(chatId || '').trim();
    const bareId = stripJidDevice(rawId);

    // Pull known contact display name / phone / lid from both direct key and linked LID contacts
    const extraNames = [];
    const extraDigits = [];
    const allIds = [rawId, ...(Array.isArray(altIds) ? altIds : [altIds])].filter(Boolean);
    const bareSet = new Set(allIds.map((id) => stripJidDevice(id)).filter(Boolean));

    for (const id of allIds) {
      const c = this.state.contacts?.[this.chatKey(platform, id)];
      if (c?.displayName) extraNames.push(c.displayName);
      if (c?.phone) extraDigits.push(normalizeDigits(c.phone));
      if (c?.lid) extraNames.push(c.lid);
      const d = normalizeDigits(id);
      if (d) extraDigits.push(d);
    }

    // Reverse scan for contacts whose lid or normalized chatId matches incoming LID/PN
    for (const c of Object.values(this.state.contacts || {})) {
      if (c.platform !== platform) continue;
      if (
        (c.lid && bareSet.has(stripJidDevice(c.lid))) ||
        bareSet.has(stripJidDevice(c.chatId))
      ) {
        if (c.displayName) extraNames.push(c.displayName);
        if (c.phone) extraDigits.push(normalizeDigits(c.phone));
        if (c.chatId) extraDigits.push(normalizeDigits(c.chatId));
      }
    }

    const candidates = [rawId, bareId, String(displayName || '').trim(), ...allIds, ...extraNames]
      .map((s) => String(s).trim().toLowerCase())
      .filter(Boolean);
    const digitCandidates = [...new Set([normalizeDigits(bareId), ...extraDigits].filter((d) => d.length >= 6))];

    const matchesList = (list) =>
      list.some((entry) => {
        const needle = String(entry || '').trim().toLowerCase();
        if (!needle) return false;
        if (candidates.some((c) => c === needle || (needle.length >= 2 && c.includes(needle)))) {
          return true;
        }
        const entryDigits = normalizeDigits(entry);
        if (entryDigits.length >= 6) {
          return digitCandidates.some((d) => phonesMatch(d, entryDigits));
        }
        return false;
      });

    if (mode === 'allowlist') return matchesList(allowlist);
    if (mode === 'blocklist') return !matchesList(blocklist);
    return true;
  }

  getConversation(platform, chatId) {
    return this.state.conversations[this.chatKey(platform, chatId)] || null;
  }

  isChatPaused(platform, chatId) {
    const conv = this.getConversation(platform, chatId);
    if (!conv) return false;
    if (conv.manuallyPaused) return true;
    if (conv.pausedUntil && conv.pausedUntil > Date.now()) return true;
    return false;
  }

  setChatPaused(platform, chatId, { paused, minutes = null, reason = '' }) {
    const key = this.chatKey(platform, chatId);
    const existing = this.state.conversations[key] || {
      key,
      platform,
      chatId,
      displayName: chatId,
      messages: [],
      updatedAt: Date.now(),
    };

    if (paused) {
      if (minutes && minutes > 0) {
        existing.pausedUntil = Date.now() + minutes * 60 * 1000;
        existing.manuallyPaused = false;
      } else {
        existing.manuallyPaused = true;
        existing.pausedUntil = null;
      }
      existing.pauseReason = reason || 'Paused';
    } else {
      existing.manuallyPaused = false;
      existing.pausedUntil = null;
      existing.pauseReason = '';
    }

    this.state.conversations[key] = existing;
    this.save();
    return existing;
  }

  appendMessage(platform, chatId, displayName, role, text, meta = {}) {
    const key = this.chatKey(platform, chatId);
    const now = Date.now();
    const conv = this.state.conversations[key] || {
      key,
      platform,
      chatId,
      displayName: displayName || chatId,
      manuallyPaused: false,
      pausedUntil: null,
      pauseReason: '',
      messages: [],
      updatedAt: now,
    };

    if (displayName && displayName !== chatId) {
      conv.displayName = displayName;
    }

    conv.messages.push({
      id: `m-${crypto.randomBytes(4).toString('hex')}`,
      role, // 'friend' | 'me'
      text,
      timestamp: now,
      auto: Boolean(meta.auto),
      manual: Boolean(meta.manual),
    });

    if (conv.messages.length > 40) {
      conv.messages = conv.messages.slice(-40);
    }
    conv.updatedAt = now;
    this.state.conversations[key] = conv;

    if (platform !== 'simulator') {
      this.upsertContacts([
        {
          platform,
          chatId,
          displayName: conv.displayName,
          updatedAt: now,
        },
      ]);
    }

    const event = {
      id: `ev-${crypto.randomBytes(4).toString('hex')}`,
      platform,
      chatId,
      displayName: conv.displayName,
      role,
      text,
      auto: Boolean(meta.auto),
      manual: Boolean(meta.manual),
      timestamp: now,
    };
    this.state.activityLog.unshift(event);
    if (this.state.activityLog.length > 100) {
      this.state.activityLog = this.state.activityLog.slice(0, 100);
    }

    this.save();
    return { conversation: conv, event };
  }

  clearConversation(platform, chatId) {
    const key = this.chatKey(platform, chatId);
    if (this.state.conversations[key]) {
      delete this.state.conversations[key];
      this.save();
    }
  }

  clearAllConversations() {
    this.state.conversations = {};
    this.state.activityLog = [];
    this.save();
  }

  clearContacts() {
    this.state.contacts = {};
    this.save();
  }
}

export function parseTrainingSnippet(rawText, myName = 'Me') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const myLower = myName.trim().toLowerCase();
  const parsed = [];

  for (const line of lines) {
    const waMatch = line.match(/^(?:\[?[\d/.-]+,?\s+[\d:]+(?:\s?[APMapm]{2})?\]?\s*(?:-|\])\s*)([^:]{1,40}):\s+(.+)$/);
    const simpleMatch = !waMatch ? line.match(/^([^:]{1,30}):\s+(.+)$/) : null;
    const match = waMatch || simpleMatch;
    if (!match) continue;

    const speaker = match[1].trim();
    const text = match[2].trim();
    if (!text || text === '<Media omitted>') continue;

    const spLower = speaker.toLowerCase();
    const isMe = spLower === 'me' || spLower === 'you' || spLower === 'agent' || (myLower && spLower === myLower);
    parsed.push({ isMe, speaker, text });
  }

  const pairs = [];
  let pendingFriend = [];
  for (const msg of parsed) {
    if (!msg.isMe) {
      pendingFriend.push(msg.text);
    } else if (pendingFriend.length > 0) {
      pairs.push({
        friend: pendingFriend.join(' '),
        reply: msg.text,
        tag: 'imported',
      });
      pendingFriend = [];
    }
  }
  return pairs;
}
