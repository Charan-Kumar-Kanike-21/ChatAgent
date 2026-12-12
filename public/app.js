let appState = null;
let authState = null;
let selectedChatKey = null;
let ws = null;
let deferredInstallPrompt = null;

const $ = (id) => document.getElementById(id);

const TAB_HEADERS = {
  connections: {
    title: 'Connect & Select Friends',
    subtitle: 'Link WhatsApp or Instagram and choose which friends get instant replies.',
  },
  inbox: {
    title: 'Live Inbox',
    subtitle: 'Monitor incoming messages, pause AI per friend, or reply manually.',
  },
  training: {
    title: 'Train AI',
    subtitle: 'Configure tone, timing, example dialogues, and personal knowledge.',
  },
  simulator: {
    title: 'Setup & Account',
    subtitle: 'Test replies, choose your AI model, and manage Google Account security.',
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
  if (res.status === 401) {
    showAuthGate('Session expired. Please sign in with Google.');
    throw new Error('Authentication required');
  }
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

function switchTab(tabName) {
  document.querySelectorAll('.tab, .mobile-nav-btn').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
  const meta = TAB_HEADERS[tabName];
  if (meta) {
    $('pageTitle').textContent = meta.title;
    const sub = document.querySelector('.page-subtitle');
    if (sub) sub.textContent = meta.subtitle;
  }
}

function setAuthMode(mode) {
  const isRegister = mode === 'register';
  $('authTabSignIn').classList.toggle('active', !isRegister);
  $('authTabSignUp').classList.toggle('active', isRegister);
  $('localLoginForm').classList.toggle('hidden', isRegister);
  $('localRegisterForm').classList.toggle('hidden', !isRegister);
}

// ====== AUTH GATE & ACCOUNT RENDERING ======
function showAuthGate(errorMessage = '') {
  $('appWorkspace').classList.add('hidden');
  $('authGate').classList.remove('hidden');

  const errBox = $('authErrorBox');
  if (errorMessage) {
    errBox.textContent = errorMessage;
    errBox.classList.remove('hidden');
  } else {
    errBox.classList.add('hidden');
  }

  const googleReady = Boolean(authState?.googleConfigured);
  const hasAnyUser = Boolean(authState?.hasAnyUser);
  const authActive = Boolean(authState?.authActive);

  $('googleSignInBtn').classList.toggle('hidden', !googleReady);
  $('authDivider').classList.toggle('hidden', !googleReady);
  $('localPreviewBtn').classList.toggle('hidden', authActive);

  if (!hasAnyUser) {
    setAuthMode('register');
    $('localAuthHint').textContent = 'Create your first account above to get started.';
  } else {
    setAuthMode('login');
    $('localAuthHint').textContent = 'New here? Tap Create Account above to register your own email & password.';
  }

  if (authState?.redirectUri) {
    $('setupRedirectUri').value = authState.redirectUri;
  }
}

function showWorkspace() {
  $('authGate').classList.add('hidden');
  $('appWorkspace').classList.remove('hidden');
}

function renderAuthInfo() {
  const user = authState?.user;
  const cfg = appState?.authConfig || authState || {};

  if (user) {
    $('userDisplayName').textContent = user.name || 'Google User';
    $('userEmailText').textContent = user.email;
    if (user.picture) {
      $('userAvatarImg').src = user.picture;
      $('userAvatarImg').classList.remove('hidden');
      $('userAvatarFallback').classList.add('hidden');
    } else {
      $('userAvatarFallback').textContent = (user.name || user.email || 'U')[0].toUpperCase();
      $('userAvatarImg').classList.add('hidden');
      $('userAvatarFallback').classList.remove('hidden');
    }
  } else {
    $('userDisplayName').textContent = 'Local Preview';
    $('userEmailText').textContent = cfg.googleConfigured ? 'Sign in required' : 'Google login not set';
    $('userAvatarFallback').textContent = 'G';
    $('userAvatarImg').classList.add('hidden');
    $('userAvatarFallback').classList.remove('hidden');
  }

  const badge = $('accountAuthBadge');
  if (cfg.googleConfigured) {
    badge.className = 'status-badge connected';
    badge.textContent = (cfg.allowedEmails || []).length
      ? `Locked (${cfg.allowedEmails.length} Gmail)`
      : 'Google OAuth Active';
  } else {
    badge.className = 'status-badge needs_token';
    badge.textContent = 'Not Configured';
  }

  $('accAllowedEmails').value = (cfg.allowedEmails || []).join(', ');
  $('accPublicUrl').value = cfg.publicUrl || '';
  $('accClientHint').textContent = cfg.googleClientIdPreview ? `(Saved: ${cfg.googleClientIdPreview})` : '(Not set)';
  const originBase = cfg.publicUrl || window.location.origin;
  if ($('healthKeepAliveUrl')) {
    $('healthKeepAliveUrl').value = `${originBase.replace(/\/+$/, '')}/healthz`;
  }
}

async function refreshAdminOverview() {
  const card = $('adminDbCard');
  if (!card) return;
  const isAdmin = Boolean(appState?.isAdmin || authState?.user?.isAdmin);
  card.classList.toggle('hidden', !isAdmin);
  if (!isAdmin) return;

  try {
    const data = await api('/api/admin/overview');
    $('statTotalUsers').textContent = data.totalUsers ?? 0;
    $('statActiveWa').textContent = data.activeWhatsapp ?? 0;
    $('statActiveIg').textContent = data.activeInstagram ?? 0;
    $('statTotalMsgs').textContent = data.totalMessages ?? 0;

    const isPrimary = Boolean(data.isPrimaryAdmin || appState?.isPrimaryAdmin || authState?.user?.isPrimaryAdmin);
    $('primaryAdminControls')?.classList.toggle('hidden', !isPrimary);

    if (isPrimary && $('grantedAdminChips')) {
      const grants = data.grantedAdmins || [];
      $('grantedAdminChips').innerHTML = grants.length
        ? grants
            .map(
              (g) => `
              <span class="friend-chip">
                ${escapeHtml(g.email)}
                <button type="button" data-revoke-admin="${escapeHtml(g.email)}" title="Remove admin">✕</button>
              </span>`
            )
            .join('')
        : '<span class="muted">Only kanikecharankumar21@gmail.com is admin right now.</span>';

      $('grantedAdminChips').querySelectorAll('[data-revoke-admin]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api('/api/admin/admins', 'POST', { email: btn.dataset.revokeAdmin, action: 'revoke' });
          await refreshAdminOverview();
          showToast(`Removed admin from ${btn.dataset.revokeAdmin}`);
        });
      });
    }

    $('adminUsersList').innerHTML =
      (data.users || [])
        .map(
          (u) => `
          <div class="list-card">
            <div>
              <div>
                <strong>${escapeHtml(u.name)}</strong>
                ${u.isPrimaryAdmin ? '<span class="tag allowed">primary admin</span>' : u.role === 'admin' ? '<span class="tag allowed">admin</span>' : ''}
              </div>
              <div class="muted">${escapeHtml(u.email)} • ${escapeHtml(u.authMethod)} • Joined ${new Date(u.createdAt).toLocaleDateString()}</div>
            </div>
            <div style="text-align:right; font-size:0.75rem; color:var(--text-secondary);">
              <div>WA: ${escapeHtml(u.whatsappStatus)}</div>
              <div>${u.selectedFriendsCount} friends • ${u.messagesCount} msgs</div>
            </div>
          </div>`
        )
        .join('') || '<div class="empty-state">No registered users yet.</div>';
  } catch {
    // ignore if non-admin
  }
}
function renderQuickSteps() {
  const waOk = appState?.whatsappStatus?.status === 'connected';
  const igOk = appState?.instagramStatus?.status === 'connected';
  const hasFriends = (appState?.filters?.allowlist || []).length > 0 || appState?.filters?.mode !== 'allowlist';
  const s = appState?.settings || {};
  const hasAi =
    (s.provider === 'gemini' && s.hasGeminiKey) ||
    (s.provider === 'openai' && s.hasOpenaiKey) ||
    s.provider === 'ollama';

  $('stepWaPill').classList.toggle('done', waOk || igOk);
  $('stepFriendsPill').classList.toggle('done', hasFriends);
  $('stepAiPill').classList.toggle('done', hasAi);
}

function renderTopbar() {
  const s = appState.settings;
  const f = appState.filters || {};
  $('globalToggle').checked = Boolean(s.globalEnabled);
  $('globalToggleLabel').textContent = s.globalEnabled ? 'Auto-Reply ON' : 'Paused';

  const count = (f.allowlist || []).length;
  if (f.mode === 'allowlist') {
    $('filterSummaryBadge').textContent = `${count} selected`;
  } else if (f.mode === 'blocklist') {
    $('filterSummaryBadge').textContent = `${(f.blocklist || []).length} blocked`;
  } else {
    $('filterSummaryBadge').textContent = 'All contacts';
  }

  const labels = {
    gemini: `Gemini (${s.geminiModel})`,
    openai: `OpenAI (${s.openaiModel})`,
    ollama: `Ollama (${s.ollamaModel})`,
    demo: 'Offline Mode',
  };
  $('providerBadge').textContent = labels[s.provider] || s.provider;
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
      placeholder.innerHTML = 'Saved session found. Tap <strong>Connect</strong> to reconnect, or <strong>Fresh QR</strong> for a new scan.';
    } else {
      placeholder.innerHTML = 'Tap <strong>Connect</strong> to show a QR code, or link using your phone number below.';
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
    connected: status.igUsername ? `Connected (@${status.igUsername})` : 'Connected',
    needs_token: 'Needs Login',
  };
  badge.textContent = map[status.status] || 'Disconnected';

  $('igSubLabel').textContent = status.igUsername
    ? `Linked as @${status.igUsername}`
    : 'Official Instagram Login (OAuth 2.0)';
  $('igStageText').textContent = status.hasPageAccessToken
    ? `Instagram linked${status.igUsername ? ` as @${status.igUsername}` : ''}. Toggle auto-reply below anytime.`
    : 'Sign in securely with Instagram to enable instant DM replies (requires Creator/Business account).';

  $('igEnabledToggle').checked = Boolean(ig.enabled);
  $('igMetaAppId').value = ig.metaAppId || '';
  $('igOAuthRedirect').value = `${window.location.origin}/api/instagram/oauth/callback`;
  const whPath = appState.instagramWebhookUrl || '/api/instagram/webhook';
  $('igWebhookUrl').value = `${window.location.origin}${whPath}`;
  $('igVerifyToken').value = ig.verifyToken || '';
  $('igAccountId').value = ig.igAccountId || '';
  $('igTokenHint').textContent = ig.hasPageAccessToken ? `(Saved: ${ig.pageAccessTokenPreview})` : '(Not set)';
  $('igDisconnectBtn').disabled = !status.hasPageAccessToken && !ig.enabled;
}

function renderFilters() {
  const f = appState.filters || { mode: 'allowlist', allowlist: [], blocklist: [] };
  $('filterMode').value = f.mode || 'allowlist';
  $('filterBlockInput').value = (f.blocklist || []).join(', ');
  $('blocklistBox').classList.toggle('hidden', f.mode !== 'blocklist');

  const chips = $('allowChips');
  if (!(f.allowlist || []).length) {
    chips.innerHTML = '<span class="muted">No friends added yet — add a name/number or toggle someone on the right.</span>';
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
        showToast(`Removed ${target}`);
      });
    });
  }

  const picker = $('contactPickerList');
  const combined = new Map();
  for (const c of appState.contacts || []) {
    if (!c.isGroup) combined.set(c.key, c);
  }

  const rows = [...combined.values()];
  if ($('clearContactsBtn')) {
    $('clearContactsBtn').disabled = rows.length === 0;
  }
  if (!rows.length) {
    picker.innerHTML = '<div class="empty-state">Contacts appear here once WhatsApp connects or a friend messages you.</div>';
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
  if ($('clearInboxBtn')) {
    $('clearInboxBtn').disabled = convs.length === 0;
  }
  const list = $('convList');

  if (!convs.length) {
    list.innerHTML = '<div class="empty-state">No conversations yet.</div>';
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
                ${c.platform !== 'simulator' && c.isAllowed ? '<span class="tag allowed">allowed</span>' : ''}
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
        $('inboxLayout').classList.add('mobile-chat-open');
        renderInbox();
      });
    });
  }

  const active = convs.find((c) => c.key === selectedChatKey) || convs[0] || null;
  if (active && !selectedChatKey) selectedChatKey = active.key;

  const msgBox = $('threadMessages');
  if (!active) {
    $('threadTitle').textContent = 'Select a conversation';
    $('threadMeta').textContent = 'Incoming messages and replies appear here live.';
    $('threadActions').style.display = 'none';
    $('manualSendInput').disabled = true;
    $('manualSendBtn').disabled = true;
    msgBox.innerHTML = '<div class="empty-state">Select a chat to view messages or reply manually.</div>';
    return;
  }

  const isPaused = active.manuallyPaused || (active.pausedUntil && active.pausedUntil > Date.now());
  const isRealChat = active.platform !== 'simulator';
  $('threadTitle').textContent = active.displayName || active.chatId;
  $('threadMeta').textContent = `${active.platform.toUpperCase()} • ${
    isRealChat && !active.isAllowed ? 'Ignored (not selected)' : isPaused ? active.pauseReason || 'Paused' : 'Auto-reply active'
  }`;
  $('threadActions').style.display = 'flex';
  $('threadAllowToggleBtn').style.display = isRealChat ? 'inline-flex' : 'none';
  $('threadAllowToggleBtn').textContent = active.isAllowed ? 'Remove Allowed' : 'Allow AI';
  $('threadPauseToggleBtn').textContent = isPaused ? 'Resume' : 'Pause';
  $('manualSendInput').disabled = false;
  $('manualSendBtn').disabled = false;

  msgBox.innerHTML = (active.messages || [])
    .map(
      (m) => `
      <div class="bubble-row ${m.role === 'me' ? 'me' : 'friend'}">
        <div class="bubble">${escapeHtml(m.text)}</div>
        <div class="bubble-meta">${m.role === 'me' ? (m.auto ? 'AI Twin' : 'You') : escapeHtml(active.displayName)} • ${new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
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
  $('pAutoPauseMins').value = p.autoPauseOnManualReplyMinutes ?? 0;
  $('pMinDelay').value = p.minDelaySec ?? 1.0;
  $('pMaxDelay').value = p.maxDelaySec ?? 3.5;
  $('pLowercase').checked = Boolean(p.lowercaseMode);
  $('pSplitMessages').checked = Boolean(p.splitMessages);

  $('examplesList').innerHTML =
    (appState.examples || [])
      .slice(0, 60)
      .map(
        (ex) => `
      <div class="list-card">
        <div>
          <div><strong>Friend:</strong> ${escapeHtml(ex.friend)}</div>
          <div><strong>Reply:</strong> ${escapeHtml(ex.reply)}</div>
        </div>
        <button class="btn btn-small btn-danger" data-del-ex="${escapeHtml(ex.id)}">✕</button>
      </div>`
      )
      .join('') || '<div class="empty-state">No examples yet. Add some above.</div>';

  $('examplesList').querySelectorAll('[data-del-ex]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/examples/${btn.dataset.delEx}`, 'DELETE');
      showToast('Example removed');
    });
  });

  $('knowledgeList').innerHTML =
    (appState.knowledge || [])
      .map(
        (k) => `
      <div class="list-card">
        <div>
          <div><strong>${escapeHtml(k.title)}</strong></div>
          <div class="muted">${escapeHtml(k.content)}</div>
        </div>
        <button class="btn btn-small btn-danger" data-del-kb="${escapeHtml(k.id)}">✕</button>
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
    simBox.innerHTML = '<div class="empty-state">Send a test message below as your friend.</div>';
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
  renderQuickSteps();
  renderAuthInfo();
  renderWhatsApp();
  renderInstagram();
  renderFilters();
  renderInbox();
  renderTraining();
  renderSettingsAndSimulator();
  refreshAdminOverview();
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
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
        renderQuickSteps();
      }
    } else if (msg.type === 'instagram_status') {
      if (appState) {
        appState.instagramStatus = msg.payload;
        renderInstagram();
        renderQuickSteps();
      }
    } else if (msg.type === 'message' || msg.type === 'chat_update') {
      api('/api/state')
        .then((fresh) => {
          appState = fresh;
          renderAll();
        })
        .catch(() => {});
    } else if (msg.type === 'log' && msg.payload?.type === 'error') {
      showToast(msg.payload.text, true);
    }
  };
  ws.onclose = (ev) => {
    if (ev.code === 4001) return;
    setTimeout(connectWebSocket, 2500);
  };
}

async function enterDashboard() {
  showWorkspace();
  appState = await api('/api/state');
  renderAll();
  connectWebSocket();
}

function bindEvents() {
  // PWA install prompt & mobile choice modal
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (!isStandalone && !localStorage.getItem('chatagent_web_choice')) {
      $('installChoiceModal').classList.remove('hidden');
    }
  });

  const openInstallGuide = () => {
    $('mobileShareUrl').value = appState?.authConfig?.publicUrl || authState?.publicUrl || window.location.origin;
    $('installModal').classList.remove('hidden');
  };

  const triggerInstall = async () => {
    $('installChoiceModal').classList.add('hidden');
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
    } else {
      openInstallGuide();
    }
  };

  $('installAppBtn').addEventListener('click', triggerInstall);
  $('choiceInstallBtn').addEventListener('click', triggerInstall);
  $('choiceContinueWebBtn').addEventListener('click', () => {
    localStorage.setItem('chatagent_web_choice', 'web');
    $('installChoiceModal').classList.add('hidden');
  });
  $('closeChoiceModal').addEventListener('click', () => $('installChoiceModal').classList.add('hidden'));
  $('closeInstallModal').addEventListener('click', () => $('installModal').classList.add('hidden'));
  $('installModal').addEventListener('click', (e) => {
    if (e.target === $('installModal')) $('installModal').classList.add('hidden');
  });
  $('copyMobileLinkBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('mobileShareUrl').value);
    showToast('Mobile app link copied');
  });
  $('copyHealthUrlBtn')?.addEventListener('click', () => {
    navigator.clipboard.writeText($('healthKeepAliveUrl').value);
    showToast('Health check URL copied for UptimeRobot');
  });
  $('refreshAdminBtn')?.addEventListener('click', async () => {
    await refreshAdminOverview();
    showToast('User database stats refreshed');
  });
  $('grantAdminForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('grantAdminEmailInput').value.trim();
    if (!email) return;
    try {
      await api('/api/admin/admins', 'POST', { email, action: 'grant' });
      $('grantAdminEmailInput').value = '';
      await refreshAdminOverview();
      showToast(`Granted admin access to ${email}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  if ((isMobileDevice || new URLSearchParams(window.location.search).get('install') === '1') && !isStandalone && !localStorage.getItem('chatagent_web_choice')) {
    setTimeout(() => $('installChoiceModal').classList.remove('hidden'), 600);
  }

  // Show / Hide password toggles
  document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.togglePw);
      if (!input) return;
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      btn.textContent = isHidden ? 'Hide' : 'Show';
    });
  });

  // Auth mode tabs (Sign In | Create Account)
  $('authTabSignIn').addEventListener('click', () => {
    $('authErrorBox').classList.add('hidden');
    setAuthMode('login');
  });
  $('authTabSignUp').addEventListener('click', () => {
    $('authErrorBox').classList.add('hidden');
    setAuthMode('register');
  });

  // Sign In form
  $('localLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    try {
      const res = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Sign in failed');
      authState = { ...authState, authenticated: true, user: data.user, ...data };
      $('loginPassword').value = '';
      await enterDashboard();
      showToast(`Signed in as ${data.user.email}`);
    } catch (err) {
      showAuthGate(err.message);
    }
  });

  // First-time Create Account form
  $('localRegisterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('regName').value.trim();
    const email = $('regEmail').value.trim();
    const password = $('regPassword').value;
    const confirmPassword = $('regConfirmPassword').value;
    try {
      const res = await fetch('/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Account creation failed');
      authState = { ...authState, authenticated: true, user: data.user, ...data };
      $('regPassword').value = '';
      $('regConfirmPassword').value = '';
      await enterDashboard();
      showToast(`Account created for ${data.user.email}`);
    } catch (err) {
      showAuthGate(err.message);
    }
  });

  // Auth setup form
  $('copyRedirectBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('setupRedirectUri').value);
    showToast('Redirect URI copied');
  });

  $('authSetupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          googleClientId: $('setupClientId').value.trim(),
          googleClientSecret: $('setupClientSecret').value.trim(),
          allowedEmail: $('setupAllowedEmail').value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Setup failed');
      authState = { ...authState, ...data };
      showAuthGate('');
      showToast('Google Login enabled! Click Continue with Google.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('localPreviewBtn').addEventListener('click', async () => {
    try {
      await enterDashboard();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  const handleLogout = async () => {
    await fetch('/auth/logout', { method: 'POST' });
    if (ws) ws.close(4001, 'Logged out');
    authState = await fetch('/auth/status').then((r) => r.json());
    showAuthGate('');
  };
  $('logoutBtn').addEventListener('click', handleLogout);
  $('accLogoutBtn').addEventListener('click', handleLogout);

  $('accountAuthForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const allowedEmails = $('accAllowedEmails')
        .value.split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      const payload = {
        allowedEmails,
        publicUrl: $('accPublicUrl').value.trim(),
      };
      if ($('accClientId').value.trim()) payload.googleClientId = $('accClientId').value.trim();
      if ($('accClientSecret').value.trim()) payload.googleClientSecret = $('accClientSecret').value.trim();

      const res = await api('/auth/setup', 'POST', payload);
      $('accClientId').value = '';
      $('accClientSecret').value = '';
      authState = { ...authState, ...res };
      appState = await api('/api/state');
      renderAll();
      showToast('Google Account security updated');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Navigation (sidebar + mobile bottom bar)
  document.querySelectorAll('.tab, .mobile-nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('mobileBackBtn').addEventListener('click', () => {
    $('inboxLayout').classList.remove('mobile-chat-open');
  });

  $('globalToggle').addEventListener('change', async (e) => {
    await api('/api/settings', 'POST', { globalEnabled: e.target.checked });
    showToast(e.target.checked ? 'Auto-reply enabled' : 'Auto-reply paused');
  });

  // WhatsApp buttons
  $('waConnectBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/connect', 'POST', { forceFresh: false });
    showToast('Connecting WhatsApp...');
  });
  $('waFreshQrBtn').addEventListener('click', async () => {
    await api('/api/whatsapp/connect', 'POST', { forceFresh: true });
    showToast('Generating fresh QR code...');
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
    if (!phone) return showToast('Enter phone number with country code', true);
    $('waPairCodeBtn').disabled = true;
    try {
      const res = await api('/api/whatsapp/pairing-code', 'POST', { phoneNumber: phone });
      showToast(`Pairing code: ${res.pairingCode}`);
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
    showToast(e.target.checked ? 'Instagram auto-reply OFF' : 'Instagram auto-reply ON');
  });
  $('saveIgBtn').addEventListener('click', async () => {
    await api('/api/instagram/config', 'POST', {
      metaAppId: $('igMetaAppId').value.trim(),
      verifyToken: $('igVerifyToken').value.trim(),
      pageAccessToken: $('igAccessToken').value.trim(),
      igAccountId: $('igAccountId').value.trim(),
      appSecret: $('igAppSecret').value.trim(),
    });
    $('igAccessToken').value = '';
    $('igAppSecret').value = '';
    showToast('Instagram settings saved');
  });
  $('igDisconnectBtn').addEventListener('click', async () => {
    await api('/api/instagram/disconnect', 'POST');
    showToast('Instagram disconnected');
  });
  $('copyIgRedirectBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('igOAuthRedirect').value);
    showToast('OAuth Redirect URI copied');
  });
  $('testIgBtn').addEventListener('click', async () => {
    const res = await api('/api/instagram/test-webhook', 'POST', {
      senderId: 'ig_bestie_101',
      friendName: '@bestie_demo',
      text: 'yoo u free tonight?',
    });
    showToast(res.result?.replied ? `IG simulated: ${res.result.bubbles.join(' / ')}` : res.result?.reason || 'Processed');
  });
  $('copyWebhookBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('igWebhookUrl').value);
    showToast('Webhook URL copied');
  });
  $('copyVerifyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText($('igVerifyToken').value);
    showToast('Verify token copied');
  });

  // Filters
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
    showToast(`Added ${val}`);
  });

  $('saveBlocklistBtn').addEventListener('click', async () => {
    const list = $('filterBlockInput').value.split(',').map((x) => x.trim()).filter(Boolean);
    await api('/api/filters', 'POST', { mode: 'blocklist', blocklist: list });
    showToast('Blocklist updated');
  });

  $('clearContactsBtn').addEventListener('click', async () => {
    await api('/api/contacts', 'DELETE');
    if (appState) appState.contacts = [];
    renderFilters();
    showToast('Detected contacts cleared');
  });

  $('clearInboxBtn').addEventListener('click', async () => {
    await api('/api/chats', 'DELETE');
    selectedChatKey = null;
    $('inboxLayout').classList.remove('mobile-chat-open');
    if (appState) appState.conversations = [];
    renderInbox();
    showToast('Inbox history cleared');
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
    showToast(`Paused AI for ${c.displayName} (15m)`);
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
    showToast('Behavior saved');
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
      showToast('Example added');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('importBulkBtn').addEventListener('click', async () => {
    const bulkText = $('bulkSnippetInput').value.trim();
    if (!bulkText) return;
    const res = await api('/api/examples', 'POST', { bulkText });
    $('bulkSnippetInput').value = '';
    showToast(`Imported ${res.addedCount} pairs`);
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
      showToast(`Replied via ${res.provider}`);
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
    showToast('AI provider saved');
  });

  $('testProviderBtn').addEventListener('click', async () => {
    $('providerTestResult').textContent = 'Testing AI connection...';
    try {
      const res = await api('/api/provider/test', 'POST');
      $('providerTestResult').textContent = `Connected (${res.provider}): "${res.sample.join(' / ')}"`;
    } catch (err) {
      $('providerTestResult').textContent = err.message;
    }
  });
}

(async function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error') || params.get('ig_error');
  if (params.get('auth_error') || params.get('ig_error')) {
    window.history.replaceState({}, document.title, '/');
  }

  authState = await fetch('/auth/status').then((r) => r.json());
  if (authState.authenticated) {
    await enterDashboard();
    if (authError) showToast(authError, true);
  } else {
    showAuthGate(authError || '');
  }
})();
