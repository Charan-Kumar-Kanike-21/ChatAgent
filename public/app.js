let appState = null;
let selectedChatKey = null;
let ws = null;

const $ = (id) => document.getElementById(id);

// Dynamic page titles per tab
const TAB_HEADERS = {
  connections: {
    title: 'Connections & Access',
    subtitle: 'Manage WhatsApp & Instagram links and control who receives replies.',
  },
  inbox: {
    title: 'Live Inbox',
    subtitle: 'Monitor incoming messages, pause AI per friend, or reply manually.',
  },
  training: {
    title: 'Training & Style',
    subtitle: 'Configure tone, timing, example dialogues, and personal knowledge.',
  },
  simulator: {
    title: 'Test & AI Model',
    subtitle: 'Verify replies in the simulator and configure your AI provider.',
  },
};

function showToast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = msg;
  $('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderTopbar() {
  const s = appState.settings;
  const f = appState.filters || {};
  $('globalToggle').checked = Boolean(s.globalEnabled);
  $('globalToggleLabel').textContent = s.globalEnabled ? 'Auto-Reply ON' : 'Auto-Reply PAUSED';

  const count = (f.allowlist || []).length;
  if (f.mode === 'allowlist') {
    $('filterSummaryBadge').textContent = count
      ? `Replying to ${count} selected friend${count === 1 ? '' : 's'}`
      : '0 friends selected (Safe mode)';
  } else if (f.mode === 'blocklist') {
    $('filterSummaryBadge').textContent = `Everyone except ${(f.blocklist || []).length} blocked`;
  } else {
    $('filterSummaryBadge').textContent = 'Replying to everyone';
  }

  const labels = {
    gemini: `Gemini (${s.geminiModel})`,
    openai: `OpenAI (${s.openaiModel})`,
    ollama: `Ollama (${s.ollamaModel})`,
    demo: 'Demo Mode (No API Key)',
  };
  $('providerBadge').textContent = `AI: ${labels[s.provider] || s.provider}`;
}

function renderWhatsApp() {
  const wa = appState.whatsappStatus || {};
  const badge = $('waStatusBadge');
  badge.className = `status-badge ${wa.status || 'disconnected'}`;
  const labelMap = {
    disconnected: 'Disconnected',
    connecting: 'Connecting...',
    qr_ready: 'Scan QR Code',
    connected: `Connected (${wa.user?.name || 'Phone'})`,
    error: 'Error',
  };
  badge.textContent = labelMap[wa.status] || wa.status;

  const qrWrap = $('waQrWrap');
  const qrImg = $('waQrImg');
  const placeholder = $('waQrPlaceholder');
  const pairingBanner = $('waPairingBanner');

  if (wa.pairingCode && wa.status !== 'connected') {
    pairingBanner.classList.remove('hidden');
    $('waPairingCode').textContent = wa.pairingCode;
  } else {
    pairingBanner.classList.add('hidden');
  }

  if (wa.status === 'qr_ready' && wa.qrDataUrl) {
    qrImg.src = wa.qrDataUrl;
    qrWrap.classList.remove('hidden');
    placeholder.classList.add('hidden');
  } else {
    qrWrap.classList.add('hidden');
    placeholder.classList.remove('hidden');
    if (wa.status === 'connected') {
      placeholder.innerHTML = `Linked to <strong>${escapeHtml(wa.user?.name || wa.user?.id || 'WhatsApp')}</strong>. Only selected contacts receive AI replies.`;
    } else if (wa.status === 'connecting') {
      placeholder.textContent = wa.lastError || 'Starting WhatsApp session...';
    } else if (wa.lastError) {
      placeholder.textContent = wa.lastError;
    } else if (wa.hasSavedSession) {
      placeholder.innerHTML = 'Saved session found. Click <strong>Connect</strong> to reconnect, or <strong>Fresh QR</strong> for a new scan.';
    } else {
      placeholder.innerHTML = 'Click <strong>Connect</strong> to generate a QR code, or enter your phone number below for an 8-digit pairing code.';
    }
  }

  $('waConnectBtn').disabled = wa.status === 'connected' || wa.status === 'connecting';
  $('waDisconnectBtn').disabled = wa.status === 'disconnected';
  $('waAutoReplyToggle').checked = Boolean(appState.whatsapp?.autoReply);
  $('waGroupsToggle').checked = Boolean(appState.whatsapp?.replyToGroups);
}

function renderInstagram() {
  const ig = appState.instagram || {};
  const status = appState.instagramStatus || {};
  const badge = $('igStatusBadge');
  badge.className = `status-badge ${status.status || 'disconnected'}`;
  const map = {
    disconnected: 'Disconnected',
    connected: 'Connected',
    needs_token: 'Needs Access Token',
  };
  badge.textContent = map[status.status] || 'Disconnected';

  $('igEnabledToggle').checked = Boolean(ig.enabled);
  $('igWebhookUrl').value = `${window.location.origin}/api/instagram/webhook`;
  $('igVerifyToken').value = ig.verifyToken || '';
  $('igAccountId').value = ig.igAccountId || '';
  $('igTokenHint').textContent = ig.hasPageAccessToken ? `(Saved: ${ig.pageAccessTokenPreview})` : '(Not set)';
}

function renderFilters() {
  const f = appState.filters || { mode: 'allowlist', allowlist: [], blocklist: [] };
  $('filterMode').value = f.mode || 'allowlist';
  $('filterBlockInput').value = (f.blocklist || []).join(', ');
  $('blocklistBox').classList.toggle('hidden', f.mode !== 'blocklist');

  const chips = $('allowChips');
  if (!(f.allowlist || []).length) {
    chips.innerHTML = '<span class="muted">No friends added yet — add a friend name/number or toggle someone on the right.</span>';
  } else {
    chips.innerHTML = f.allowlist
      .map(
        (name) => `
        <span class="friend-chip">
          ${escapeHtml(name)}
          <button type="button" data-remove-friend="${escapeHtml(name)}" title="Remove">✕</button>
        </span>`
      )
      .join('');
    chips.querySelectorAll('[data-remove-friend]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = btn.dataset.removeFriend;
        const next = (appState.filters.allowlist || []).filter((x) => x !== target);
        await api('/api/filters', 'POST', { allowlist: next });
        showToast(`Removed ${target} from selected friends`);
      });
    });
  }

  // Render known contacts & non-simulator conversations with 1-click ON/OFF switches
  const picker = $('contactPickerList');
  const combined = new Map();
  for (const c of appState.contacts || []) {
    if (!c.isGroup) combined.set(c.key, c);
  }
  for (const c of appState.conversations || []) {
    if (c.platform !== 'simulator') combined.set(c.key, c);
  }

  const rows = [...combined.values()];
  if (!rows.length) {
    picker.innerHTML = '<div class="empty-state">Once WhatsApp connects or a friend messages you, your contacts appear here for 1-click selection.</div>';
  } else {
    picker.innerHTML = rows
      .map(
        (c) => `
        <div class="contact-row">
          <div class="contact-info">
            <span class="contact-name">${escapeHtml(c.displayName || c.chatId)}</span>
            <span class="contact-sub">${escapeHtml(c.platform.toUpperCase())} • ${escapeHtml(c.phone || c.chatId.split('@')[0])}</span>
          </div>
          <label class="contact-switch-wrap">
            <span>${c.isAllowed ? 'ON' : 'OFF'}</span>
            <input type="checkbox" class="toggle-input contact-allow-toggle" data-chat-id="${escapeHtml(c.chatId)}" data-display-name="${escapeHtml(c.displayName || '')}" ${c.isAllowed ? 'checked' : ''} />
          </label>
        </div>`
      )
      .join('');

    picker.querySelectorAll('.contact-allow-toggle').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const displayName = chk.dataset.displayName;
        const chatId = chk.dataset.chatId;
        const identifier = displayName && displayName !== chatId ? displayName : chatId.split('@')[0];
        await api('/api/filters/toggle-friend', 'POST', {
          identifier,
          chatId,
          displayName,
          enabled: chk.checked,
        });
        showToast(chk.checked ? `AI enabled for ${identifier}` : `AI disabled for ${identifier}`);
      });
    });
  }
}

function renderInbox() {
  const convs = appState.conversations || [];
  $('convCount').textContent = `${convs.length} chat${convs.length === 1 ? '' : 's'}`;
  const list = $('convList');

  if (!convs.length) {
    list.innerHTML = '<div class="empty-state">No chats yet. Connect WhatsApp, simulate IG, or try the Test Chat tab!</div>';
  } else {
    list.innerHTML = convs
      .map((c) => {
        const last = c.messages?.[c.messages.length - 1];
        const isPaused = c.manuallyPaused || (c.pausedUntil && c.pausedUntil > Date.now());
        return `
          <button class="conv-item ${c.key === selectedChatKey ? 'active' : ''}" data-key="${escapeHtml(c.key)}">
            <div class="conv-top">
              <span>${escapeHtml(c.displayName || c.chatId)}</span>
              <span>
                ${c.platform !== 'simulator' && c.isAllowed ? '<span class="tag allowed">selected</span>' : ''}
                ${isPaused ? '<span class="tag paused">paused</span>' : ''}
                <span class="tag ${escapeHtml(c.platform)}">${escapeHtml(c.platform)}</span>
              </span>
            </div>
            <div class="conv-preview">${escapeHtml(last ? last.text : 'No messages')}</div>
          </button>
        `;
      })
      .join('');

    list.querySelectorAll('.conv-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedChatKey = btn.dataset.key;
        renderInbox();
      });
    });
  }

  const active = convs.find((c) => c.key === selectedChatKey) || convs[0] || null;
  if (active && !selectedChatKey) selectedChatKey = active.key;

  const msgBox = $('threadMessages');
  if (!active) {
    $('threadTitle').textContent = 'Select a conversation';
    $('threadMeta').textContent = 'Incoming messages & AI replies appear here live';
    $('threadActions').style.display = 'none';
    $('manualSendInput').disabled = true;
    $('manualSendBtn').disabled = true;
    msgBox.innerHTML = '<div class="empty-state">Choose a chat on the left to view messages, allow/block that friend, or take over manually.</div>';
    return;
  }

  const isPaused = active.manuallyPaused || (active.pausedUntil && active.pausedUntil > Date.now());
  const isRealChat = active.platform !== 'simulator';
  $('threadTitle').textContent = active.displayName || active.chatId;
  $('threadMeta').textContent = `${active.platform.toUpperCase()} • ${
    isRealChat && !active.isAllowed ? 'Ignored (not in Selected Friends)' : isPaused ? active.pauseReason || 'Paused' : 'Auto-reply active'
  }`;
  $('threadActions').style.display = 'flex';
  $('threadAllowToggleBtn').style.display = isRealChat ? 'inline-block' : 'none';
  $('threadAllowToggleBtn').textContent = active.isAllowed ? 'Remove from Selected' : '+ Allow AI Replies';
  $('threadPauseToggleBtn').textContent = isPaused ? 'Resume AI' : 'Pause AI';
  $('manualSendInput').disabled = false;
  $('manualSendBtn').disabled = false;

  msgBox.innerHTML = (active.messages || [])
    .map(
      (m) => `
      <div class="bubble-row ${m.role === 'me' ? 'me' : 'friend'}">
        <div class="bubble">${escapeHtml(m.text)}</div>
        <div class="bubble-meta">${m.role === 'me' ? (m.auto ? 'AI Twin' : 'You (Manual)') : escapeHtml(active.displayName)} • ${new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
      </div>`
    )
    .join('');
  msgBox.scrollTop = msgBox.scrollHeight;
}

function renderTraining() {
  const p = appState.persona || {};
  $('pName').value = p.name || '';
  $('pTone').value = p.tone || 'casual';
  $('pBio').value = p.bio || '';
  $('pStyleNotes').value = p.styleNotes || '';
  $('pLanguageHint').value = p.languageHint || '';
  $('pEmojiLevel').value = p.emojiLevel || 'light';
  $('pMaxLength').value = p.maxReplyLength || 'short';
  $('pAutoPauseMins').value = p.autoPauseOnManualReplyMinutes ?? 10;
  $('pMinDelay').value = p.minDelaySec ?? 1.5;
  $('pMaxDelay').value = p.maxDelaySec ?? 4.0;
  $('pLowercase').checked = Boolean(p.lowercaseMode);
  $('pSplitMessages').checked = Boolean(p.splitMessages);

  $('examplesList').innerHTML = (appState.examples || [])
    .map(
      (ex) => `
      <div class="list-card">
        <div>
          <div><strong>Friend:</strong> ${escapeHtml(ex.friend)}</div>
          <div><strong>You:</strong> ${escapeHtml(ex.reply)}</div>
        </div>
        <button class="btn btn-small btn-danger-ghost" data-del-ex="${escapeHtml(ex.id)}">✕</button>
      </div>`
    )
    .join('') || '<div class="empty-state">No examples yet. Add some above!</div>';

  $('examplesList').querySelectorAll('[data-del-ex]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/examples/${btn.dataset.delEx}`, 'DELETE');
      showToast('Example removed');
    });
  });

  $('knowledgeList').innerHTML = (appState.knowledge || [])
    .map(
      (k) => `
      <div class="list-card">
        <div>
          <div><strong>${escapeHtml(k.title)}</strong></div>
          <div class="muted">${escapeHtml(k.content)}</div>
        </div>
        <button class="btn btn-small btn-danger-ghost" data-del-kb="${escapeHtml(k.id)}">✕</button>
      </div>`
    )
    .join('') || '<div class="empty-state">No facts added yet.</div>';

  $('knowledgeList').querySelectorAll('[data-del-kb]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/knowledge/${btn.dataset.delKb}`, 'DELETE');
      showToast('Fact removed');
    });
  });
}

function renderSettingsAndSimulator() {
  const s = appState.settings || {};
  $('sProvider').value = s.provider || 'demo';
  $('sGeminiModel').value = s.geminiModel || 'gemini-2.5-flash';
  $('geminiKeyHint').textContent = s.hasGeminiKey ? `(Saved: ${s.geminiKeyPreview})` : '(Not set)';
  $('sOpenaiBaseUrl').value = s.openaiBaseUrl || 'https://api.openai.com/v1';
  $('sOpenaiModel').value = s.openaiModel || 'gpt-4o-mini';
  $('openaiKeyHint').textContent = s.hasOpenaiKey ? `(Saved: ${s.openaiKeyPreview})` : '(Not set)';
  $('sOllamaUrl').value = s.ollamaUrl || 'http://localhost:11434';
  $('sOllamaModel').value = s.ollamaModel || 'llama3.2';

  document.querySelectorAll('.provider-box').forEach((box) => {
    box.classList.toggle('hidden', box.dataset.provider !== $('sProvider').value);
  });

  const simFriend = $('simFriendName').value.trim() || 'Sam (Friend)';
  const simChatId = `sim_${simFriend.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  const simConv = (appState.conversations || []).find((c) => c.platform === 'simulator' && c.chatId === simChatId);
  const simBox = $('simMessages');
  if (!simConv || !simConv.messages?.length) {
    simBox.innerHTML = '<div class="empty-state">Send a message below pretending to be your friend!</div>';
  } else {
    simBox.innerHTML = simConv.messages
      .map(
        (m) => `
        <div class="bubble-row ${m.role === 'me' ? 'me' : 'friend'}">
          <div class="bubble">${escapeHtml(m.text)}</div>
          <div class="bubble-meta">${m.role === 'me' ? 'AI Twin' : escapeHtml(simFriend)}</div>
        </div>`
      )
      .join('');
    simBox.scrollTop = simBox.scrollHeight;
  }
}

function renderAll() {
  if (!appState) return;
  renderTopbar();
  renderWhatsApp();
  renderInstagram();
  renderFilters();
  renderInbox();
  renderTraining();
  renderSettingsAndSimulator();
}

function connectWebSocket() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'init' || msg.type === 'state_sync') {
      appState = msg.payload;
      renderAll();
    } else if (msg.type === 'whatsapp_status') {
      if (appState) {
        appState.whatsappStatus = msg.payload;
        renderWhatsApp();
      }
    } else if (msg.type === 'instagram_status') {
      if (appState) {
        appState.instagramStatus = msg.payload;
        renderInstagram();
      }
    } else if (msg.type === 'message' || msg.type === 'chat_update') {
      api('/api/state').then((fresh) => {
        appState = fresh;
        renderAll();
      });
    } else if (msg.type === 'log' && msg.payload?.type === 'error') {
      showToast(msg.payload.text, true);
    }
  };
  ws.onclose = () => {
    setTimeout(connectWebSocket, 2000);
  };
}

function bindEvents() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`tab-${tab.dataset.tab}`).classList.add('active');
      const meta = TAB_HEADERS[tab.dataset.tab];
      if (meta) {
        $('pageTitle').textContent = meta.title;
        const sub = document.querySelector('.page-subtitle');
        if (sub) sub.textContent = meta.subtitle;
      }
    });
  });

  $('globalToggle').addEventListener('change', async (e) => {
    await api('/api/settings', 'POST', { globalEnabled: e.target.checked });
    showToast(e.target.checked ? 'Auto-reply enabled' : 'Auto-reply paused globally');
  });

  // WhatsApp buttons
  $('waConnectBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/connect', 'POST', { forceFresh: false });
    showToast('Connecting WhatsApp...');
  });
  $('waFreshQrBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/connect', 'POST', { forceFresh: true });
    showToast('Generating a fresh QR code...');
  });
  $('waDisconnectBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/disconnect', 'POST', { unlink: false });
    showToast('WhatsApp disconnected (session kept)');
  });
  $('waUnlinkBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/disconnect', 'POST', { unlink: true });
    showToast('WhatsApp unlinked');
  });
  $('waPairCodeBtn').addEventListener('click', async () => {
    const phone = $('waPhoneInput').value.trim();
    if (!phone) return showToast('Enter your phone number with country code first', true);
    $('waPairCodeBtn').disabled = true;
    try {
      const res = await api('/api/whatsapp/pairing-code', 'POST', { phoneNumber: phone });
      showToast(`Pairing code ready: ${res.pairingCode}`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      $('waPairCodeBtn').disabled = false;
    }
  });

  $('waAutoReplyToggle').addEventListener('change', async (e) => {
    await api('/api/whatsapp/config', 'POST', { autoReply: e.target.checked });
  });
  $('waGroupsToggle').addEventListener('change', async (e) => {
    await api('/api/whatsapp/config', 'POST', { replyToGroups: e.target.checked });
  });

  // Instagram controls
  $('igEnabledToggle').addEventListener('change', async (e) => {
    await api('/api/instagram/config', 'POST', { enabled: e.target.checked });
    showToast(e.target.checked ? 'Instagram auto-reply ON' : 'Instagram auto-reply OFF');
  });
  $('saveIgBtn').addEventListener('click', async () => {
    await api('/api/instagram/config', 'POST', {
      verifyToken: $('igVerifyToken').value.trim(),
      pageAccessToken: $('igAccessToken').value.trim(),
      igAccountId: $('igAccountId').value.trim(),
      appSecret: $('igAppSecret').value.trim(),
    });
    $('igAccessToken').value = '';
    $('igAppSecret').value = '';
    showToast('Instagram settings saved');
  });
  $('testIgBtn').addEventListener('click', async () => {
    const res = await api('/api/instagram/test-webhook', 'POST', {
      senderId: 'ig_bestie_101',
      friendName: '@bestie_demo',
      text: 'yoo u free tonight?',
    });
    showToast(res.result?.replied ? `IG simulated reply: ${res.result.bubbles.join(' / ')}` : res.result?.reason || 'Processed');
  });
  $('copyWebhookBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('igWebhookUrl').value);
    showToast('Webhook URL copied');
  });
  $('copyVerifyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('igVerifyToken').value);
    showToast('Verify token copied');
  });

  // Selected Friends / Filters
  $('filterMode').addEventListener('change', async () => {
    await api('/api/filters', 'POST', { mode: $('filterMode').value });
    showToast('Filter mode updated');
  });

  $('addFriendForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = $('addFriendInput').value.trim();
    if (!val) return;
    await api('/api/filters/toggle-friend', 'POST', { identifier: val, enabled: true });
    $('addFriendInput').value = '';
    showToast(`Added ${val} to selected friends`);
  });

  $('saveBlocklistBtn').addEventListener('click', async () => {
    const list = $('filterBlockInput').value.split(',').map((x) => x.trim()).filter(Boolean);
    await api('/api/filters', 'POST', { mode: 'blocklist', blocklist: list });
    showToast('Blocklist updated');
  });

  // Thread controls
  const getActiveConv = () => (appState?.conversations || []).find((c) => c.key === selectedChatKey);

  $('threadAllowToggleBtn').addEventListener('click', async () => {
    const c = getActiveConv();
    if (!c) return;
    const identifier = c.displayName && c.displayName !== c.chatId ? c.displayName : c.chatId.split('@')[0];
    await api('/api/filters/toggle-friend', 'POST', {
      identifier,
      chatId: c.chatId,
      displayName: c.displayName,
      enabled: !c.isAllowed,
    });
    showToast(!c.isAllowed ? `AI enabled for ${identifier}` : `AI removed for ${identifier}`);
  });

  $('threadPause15Btn').addEventListener('click', async () => {
    const c = getActiveConv();
    if (!c) return;
    await api(`/api/chats/${c.platform}/${encodeURIComponent(c.chatId)}/pause`, 'POST', { paused: true, minutes: 15 });
    showToast(`Paused AI for ${c.displayName} (15 mins)`);
  });

  $('threadPauseToggleBtn').addEventListener('click', async () => {
    const c = getActiveConv();
    if (!c) return;
    const isPaused = c.manuallyPaused || (c.pausedUntil && c.pausedUntil > Date.now());
    await api(`/api/chats/${c.platform}/${encodeURIComponent(c.chatId)}/pause`, 'POST', { paused: !isPaused });
    showToast(!isPaused ? `Paused AI for ${c.displayName}` : `Resumed AI for ${c.displayName}`);
  });

  $('threadClearBtn').addEventListener('click', async () => {
    const c = getActiveConv();
    if (!c) return;
    await api(`/api/chats/${c.platform}/${encodeURIComponent(c.chatId)}`, 'DELETE');
    showToast('Chat memory cleared');
  });

  $('manualSendForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = getActiveConv();
    const text = $('manualSendInput').value.trim();
    if (!c || !text) return;
    try {
      await api(`/api/chats/${c.platform}/${encodeURIComponent(c.chatId)}/send`, 'POST', { text });
      $('manualSendInput').value = '';
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Persona form
  $('personaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/persona', 'POST', {
      name: $('pName').value.trim(),
      tone: $('pTone').value,
      bio: $('pBio').value.trim(),
      styleNotes: $('pStyleNotes').value.trim(),
      languageHint: $('pLanguageHint').value.trim(),
      emojiLevel: $('pEmojiLevel').value,
      maxReplyLength: $('pMaxLength').value,
      autoPauseOnManualReplyMinutes: Number($('pAutoPauseMins').value || 0),
      minDelaySec: Number($('pMinDelay').value || 1),
      maxDelaySec: Number($('pMaxDelay').value || 3),
      lowercaseMode: $('pLowercase').checked,
      splitMessages: $('pSplitMessages').checked,
    });
    showToast('Style & human settings saved');
  });

  // Examples
  $('exampleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/examples', 'POST', {
        friend: $('exFriend').value.trim(),
        reply: $('exReply').value.trim(),
      });
      $('exFriend').value = '';
      $('exReply').value = '';
      showToast('Example added!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('importBulkBtn').addEventListener('click', async () => {
    const bulkText = $('bulkSnippetInput').value.trim();
    if (!bulkText) return;
    const res = await api('/api/examples', 'POST', { bulkText });
    $('bulkSnippetInput').value = '';
    showToast(`Imported ${res.addedCount} reply pairs!`);
  });

  // Knowledge Base
  $('kbForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/knowledge', 'POST', {
        title: $('kbTitle').value.trim(),
        content: $('kbContent').value.trim(),
      });
      $('kbTitle').value = '';
      $('kbContent').value = '';
      showToast('Fact added');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Simulator
  $('simFriendName').addEventListener('input', () => renderSettingsAndSimulator());
  $('simForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('simInput').value.trim();
    if (!text) return;
    $('simSendBtn').disabled = true;
    $('simInput').value = '';
    try {
      const res = await api('/api/simulator/send', 'POST', {
        friendName: $('simFriendName').value.trim(),
        text,
      });
      showToast(`Replied via ${res.provider} (${Math.round(res.delayMs / 100) / 10}s typing delay)`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      $('simSendBtn').disabled = false;
    }
  });

  // Provider settings
  $('sProvider').addEventListener('change', () => {
    document.querySelectorAll('.provider-box').forEach((box) => {
      box.classList.toggle('hidden', box.dataset.provider !== $('sProvider').value);
    });
  });

  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/settings', 'POST', {
      provider: $('sProvider').value,
      geminiApiKey: $('sGeminiKey').value.trim(),
      geminiModel: $('sGeminiModel').value.trim(),
      openaiApiKey: $('sOpenaiKey').value.trim(),
      openaiBaseUrl: $('sOpenaiBaseUrl').value.trim(),
      openaiModel: $('sOpenaiModel').value.trim(),
      ollamaUrl: $('sOllamaUrl').value.trim(),
      ollamaModel: $('sOllamaModel').value.trim(),
    });
    $('sGeminiKey').value = '';
    $('sOpenaiKey').value = '';
    showToast('AI provider settings saved');
  });

  $('testProviderBtn').addEventListener('click', async () => {
    $('providerTestResult').textContent = 'Testing AI connection...';
    try {
      const res = await api('/api/provider/test', 'POST');
      $('providerTestResult').textContent = `✅ Connected (${res.provider}): "${res.sample.join(' / ')}"`;
    } catch (err) {
      $('providerTestResult').textContent = `❌ ${err.message}`;
    }
  });
}

(async function init() {
  bindEvents();
  appState = await api('/api/state');
  renderAll();
  connectWebSocket();
})();
