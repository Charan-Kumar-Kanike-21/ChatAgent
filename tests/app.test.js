import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, parseTrainingSnippet } from '../src/store.js';
import {
  postProcessReply,
  retrieveRelevantKnowledge,
  generateHumanReply,
} from '../src/ai/engine.js';
import { expandShortcuts, detectLanguage } from '../src/ai/multilingual.js';
import { createAppServer } from '../src/server.js';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'human-chat-agent-test-'));
}

test('parseTrainingSnippet parses both simple and WhatsApp export formats', () => {
  const raw = [
    '[12/01/26, 10:30 PM] Rahul: bro u coming?',
    '[12/01/26, 10:31 PM] Alex: yeah gimme 10 mins',
    'Priya: wyd rn',
    'Me: just finishing some code lol',
  ].join('\n');

  const pairs = parseTrainingSnippet(raw, 'Alex');
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0].friend, 'bro u coming?');
  assert.equal(pairs[0].reply, 'yeah gimme 10 mins');
  assert.equal(pairs[1].friend, 'wyd rn');
  assert.equal(pairs[1].reply, 'just finishing some code lol');
});

test('Store masks secrets and enforces allowlist/blocklist filters', () => {
  const dir = makeTmpDir();
  const store = new Store(dir);

  store.updateSettings({ geminiApiKey: 'AIzaSySecretKey123456' });
  const pub = store.getPublicState();
  assert.equal(pub.settings.hasGeminiKey, true);
  assert.equal(pub.settings.geminiKeyPreview, '••••3456');
  assert.equal('geminiApiKey' in pub.settings, false);

  store.updateFilters({ mode: 'allowlist', allowlist: ['Rahul', '+91 98765 43210'] });
  assert.equal(store.isChatAllowed('whatsapp', '919999@s.whatsapp.net', 'Rahul Sharma'), true);
  assert.equal(store.isChatAllowed('whatsapp', '919876543210@s.whatsapp.net', 'Friend'), true);
  assert.equal(store.isChatAllowed('whatsapp', '918888@s.whatsapp.net', 'Random Person'), false);

  store.toggleSelectedFriend({ identifier: 'Sam', chatId: '917777@s.whatsapp.net', displayName: 'Sam', enabled: true });
  assert.equal(store.isChatAllowed('whatsapp', '917777@s.whatsapp.net', 'Sam'), true);
  // Also verifies altIds (e.g. LID <-> PN resolution with :0 device suffix & 10-digit matching) and unpausing on enable
  store.setChatPaused('whatsapp', '12345@lid', { paused: true, minutes: 10, reason: 'test' });
  store.upsertContacts([{ platform: 'whatsapp', chatId: '919876543210@s.whatsapp.net', lid: '12345@lid', displayName: 'Sam', phone: '919876543210' }]);
  assert.equal(store.isChatAllowed('whatsapp', '12345@lid', '', ['919876543210:0@s.whatsapp.net']), true);
  store.updateFilters({ mode: 'allowlist', allowlist: ['9876543210'] });
  assert.equal(store.isChatAllowed('whatsapp', '12345@lid', '', ['919876543210:0@s.whatsapp.net']), true);
  store.toggleSelectedFriend({ identifier: '12345@lid', chatId: '12345@lid', displayName: 'Sam', enabled: true });
  assert.equal(store.isChatPaused('whatsapp', '12345@lid'), false);
  store.toggleSelectedFriend({ identifier: 'Sam', chatId: '919876543210@s.whatsapp.net', displayName: 'Sam', enabled: false });
  store.updateFilters({ mode: 'allowlist', allowlist: [] });
  assert.equal(store.isChatAllowed('whatsapp', '919876543210@s.whatsapp.net', 'Sam'), false);

  store.updateFilters({ mode: 'blocklist', blocklist: ['Boss'] });
  assert.equal(store.isChatAllowed('whatsapp', '111@s.whatsapp.net', 'Boss'), false);
  assert.equal(store.isChatAllowed('whatsapp', '222@s.whatsapp.net', 'Sam'), true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('postProcessReply strips AI-isms, applies lowercase, and splits bubbles', () => {
  const persona = { lowercaseMode: true, splitMessages: true };
  const parts = postProcessReply('AI: **Wait** really? ||| Gimme 5 mins lol', persona);
  assert.deepEqual(parts, ['wait really?', 'gimme 5 mins lol']);
});

test('retrieveRelevantKnowledge and demo reply generation work cleanly', async () => {
  const dir = makeTmpDir();
  const store = new Store(dir);
  store.addKnowledge({ title: 'Dinner plan', content: 'Having pizza at 9pm' });
  store.appendMessage('simulator', 'sim_1', 'Sam', 'friend', 'yoo u free?');

  const kb = retrieveRelevantKnowledge(store.state.knowledge, 'dinner pizza tonight', 2);
  assert.equal(kb[0].title, 'Dinner plan');

  const res = await generateHumanReply({
    store,
    platform: 'simulator',
    chatId: 'sim_1',
    friendName: 'Sam',
    incomingText: 'yoo u free?',
  });
  assert.equal(res.provider, 'demo');
  assert.ok(res.bubbles.length >= 1);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Multilingual shortcuts & English/Hindi/Telugu intent replies are accurate', async () => {
  assert.equal(expandShortcuts('wyd rn').expanded, 'what are you doing right now');
  assert.equal(expandShortcuts('em chstnv ra').expanded, 'emi chestunnav ra');
  assert.equal(expandShortcuts('kkrh bhai').expanded, 'kya kar rahe ho bhai');

  assert.equal(detectLanguage('wyd rn bro?'), 'en');
  assert.equal(detectLanguage('kkrh bhai kha ho'), 'hi');
  assert.equal(detectLanguage('em chstnv ra tinnava?'), 'te');

  const dir = makeTmpDir();
  const store = new Store(dir);

  const enRes = await generateHumanReply({
    store,
    platform: 'simulator',
    chatId: 't_en',
    friendName: 'Sam',
    incomingText: 'hru?',
  });
  assert.equal(enRes.detectedLang, 'en');
  assert.ok(/good|you/i.test(enRes.bubbles.join(' ')));

  const hiRes = await generateHumanReply({
    store,
    platform: 'simulator',
    chatId: 't_hi',
    friendName: 'Rahul',
    incomingText: 'kha ho abhi?',
  });
  assert.equal(hiRes.detectedLang, 'hi');
  assert.ok(/ghar|yahipe|kaam|hu/i.test(hiRes.bubbles.join(' ')));

  const teRes = await generateHumanReply({
    store,
    platform: 'simulator',
    chatId: 't_te',
    friendName: 'Charan',
    incomingText: 'ekd unv?',
  });
  assert.equal(teRes.detectedLang, 'te');
  assert.ok(/intlo|ikkade|unna/i.test(teRes.bubbles.join(' ')));

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Server HTTP API, Simulator, and Instagram Webhook verification work end-to-end', async () => {
  const dir = makeTmpDir();
  const srv = createAppServer({ dataDir: dir, port: 0 });
  const port = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. State endpoint
    const stateRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(state.instagram.verifyToken);

    // 2. Simulator endpoint
    const simRes = await fetch(`${baseUrl}/api/simulator/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendName: 'Sam', text: 'yo whats up' }),
    });
    assert.equal(simRes.status, 200);
    const simData = await simRes.json();
    assert.equal(simData.ok, true);
    assert.ok(simData.bubbles.length >= 1);

    // 3. Instagram webhook GET verification
    const goodChallenge = await fetch(
      `${baseUrl}/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(
        state.instagram.verifyToken
      )}&hub.challenge=CHALLENGE_OK`
    );
    assert.equal(goodChallenge.status, 200);
    assert.equal(await goodChallenge.text(), 'CHALLENGE_OK');

    const badChallenge = await fetch(
      `${baseUrl}/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=NO`
    );
    assert.equal(badChallenge.status, 403);

    // 4. Enable Instagram and verify allowlist-by-default ignores unselected chats until toggled on
    await fetch(`${baseUrl}/api/instagram/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });

    const igBlockedByDefault = await fetch(`${baseUrl}/api/instagram/test-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'ig_123', friendName: '@bestie', text: 'hey u busy?' }),
    });
    const igBlockedData = await igBlockedByDefault.json();
    assert.equal(igBlockedData.result.replied, false);

    await fetch(`${baseUrl}/api/filters/toggle-friend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@bestie', chatId: 'ig_123', displayName: '@bestie', enabled: true }),
    });

    const igTest = await fetch(`${baseUrl}/api/instagram/test-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'ig_123', friendName: '@bestie', text: 'hey u busy?' }),
    });
    const igData = await igTest.json();
    assert.equal(igData.result.replied, true);

    // Pause chat and verify it stops replying
    await fetch(`${baseUrl}/api/chats/instagram/ig_123/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    const igPaused = await fetch(`${baseUrl}/api/instagram/test-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'ig_123', friendName: '@bestie', text: 'hello?' }),
    });
    const igPausedData = await igPaused.json();
    assert.equal(igPausedData.result.replied, false);

    // Clear detected contacts and clear inbox history
    const stateBeforeClear = await fetch(`${baseUrl}/api/state`).then((r) => r.json());
    assert.ok(stateBeforeClear.conversations.length >= 1);
    assert.ok(stateBeforeClear.contacts.length >= 1);

    const clearContactsRes = await fetch(`${baseUrl}/api/contacts`, { method: 'DELETE' });
    assert.equal(clearContactsRes.status, 200);
    const clearChatsRes = await fetch(`${baseUrl}/api/chats`, { method: 'DELETE' });
    assert.equal(clearChatsRes.status, 200);

    const stateAfterClear = await fetch(`${baseUrl}/api/state`).then((r) => r.json());
    assert.equal(stateAfterClear.contacts.length, 0);
    assert.equal(stateAfterClear.conversations.length, 0);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Google Auth session enforcement, owner email lock, and PWA assets work cleanly', async () => {
  const dir = makeTmpDir();
  const srv = createAppServer({ dataDir: dir, port: 0, requireAuth: 'auto' });
  const port = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0. Health check endpoints (GET & HEAD for UptimeRobot / Render)
    const healthRes = await fetch(`${baseUrl}/healthz`);
    assert.equal(healthRes.status, 200);
    const headHealth = await fetch(`${baseUrl}/healthz`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    const pingRes = await fetch(`${baseUrl}/ping`);
    assert.equal(pingRes.status, 200);

    // 1. PWA manifest, service worker, and icons load cleanly
    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.background_color, '#000000');

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    const icon192 = await fetch(`${baseUrl}/icons/icon-192.png`);
    assert.equal(icon192.status, 200);
    const icon512 = await fetch(`${baseUrl}/icons/icon-512.png`);
    assert.equal(icon512.status, 200);

    // 2. Initial Google OAuth setup
    const setupRes = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        googleClientId: 'test-client-id.apps.googleusercontent.com',
        googleClientSecret: 'test-client-secret',
        allowedEmail: 'owner@gmail.com',
      }),
    });
    assert.equal(setupRes.status, 200);

    // 3. Unauthenticated /api/state is now blocked with 401
    const unauthApi = await fetch(`${baseUrl}/api/state`);
    assert.equal(unauthApi.status, 401);

    // Unauthenticated /auth/setup overwrite is also blocked with 401
    const unauthSetup = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ googleClientId: 'hijack', googleClientSecret: 'hijack' }),
    });
    assert.equal(unauthSetup.status, 401);

    // 4. Signed session cookie grants access only to owner email
    const wrongCookie = srv.auth.signSession({ sub: '2', email: 'stranger@gmail.com', name: 'Stranger' });
    assert.equal(srv.auth.verifySessionToken(wrongCookie), null);

    const ownerCookie = srv.auth.signSession({ sub: '1', email: 'owner@gmail.com', name: 'Owner' });
    assert.equal(srv.auth.verifySessionToken(ownerCookie)?.email, 'owner@gmail.com');

    const authedApi = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: `chatagent_session=${encodeURIComponent(ownerCookie)}` },
    });
    assert.equal(authedApi.status, 200);

    // 5. Auth status reflects authenticated user and never leaks client secret
    const statusRes = await fetch(`${baseUrl}/auth/status`, {
      headers: { Cookie: `chatagent_session=${encodeURIComponent(ownerCookie)}` },
    });
    const statusJson = await statusRes.json();
    assert.equal(statusJson.authenticated, true);
    assert.equal(statusJson.user.email, 'owner@gmail.com');
    assert.equal('googleClientSecret' in statusJson, false);

    // 6. Multi-user registration (SQLite), validation, duplicate check, login, and isolated workspaces
    const invalidEmailRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bad', email: 'not-an-email', password: 'password123', confirmPassword: 'password123' }),
    });
    assert.equal(invalidEmailRes.status, 400);

    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Owner', email: 'owner@gmail.com', password: 'myAppPassword123', confirmPassword: 'myAppPassword123' }),
    });
    assert.equal(regRes.status, 201);
    const regCookie = regRes.headers.get('set-cookie').split(';')[0];

    const dupRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Owner', email: 'owner@gmail.com', password: 'myAppPassword123', confirmPassword: 'myAppPassword123' }),
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@gmail.com', password: 'wrongPassword' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@gmail.com', password: 'myAppPassword123' }),
    });
    assert.equal(goodLogin.status, 200);
    assert.ok(goodLogin.headers.get('set-cookie')?.includes('chatagent_session='));

    // Add friend to owner workspace and verify a second user has an isolated empty allowlist
    await fetch(`${baseUrl}/api/filters/toggle-friend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: regCookie },
      body: JSON.stringify({ identifier: '9876543210', enabled: true }),
    });
    await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: regCookie },
      body: JSON.stringify({ allowedEmails: [] }),
    });
    const user2Reg = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'User Two', email: 'two@gmail.com', password: 'password456', confirmPassword: 'password456' }),
    });
    assert.equal(user2Reg.status, 201);
    const user2Cookie = user2Reg.headers.get('set-cookie').split(';')[0];
    const user2State = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: user2Cookie } }).then((r) => r.json());
    assert.deepEqual(user2State.filters.allowlist, []);

    // Verify ONLY kanikecharankumar21@gmail.com is primary admin; other users start as 'user' and get 403
    const nonAdminRes1 = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: regCookie } });
    assert.equal(nonAdminRes1.status, 403);
    const nonAdminRes2 = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: user2Cookie } });
    assert.equal(nonAdminRes2.status, 403);

    const primaryReg = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Charan',
        email: 'kanikecharankumar21@gmail.com',
        password: 'adminPassword123',
        confirmPassword: 'adminPassword123',
      }),
    });
    assert.equal(primaryReg.status, 201);
    const primaryCookie = primaryReg.headers.get('set-cookie').split(';')[0];

    const adminOverview = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: primaryCookie } }).then((r) => r.json());
    assert.equal(adminOverview.ok, true);
    assert.equal(adminOverview.isPrimaryAdmin, true);
    assert.equal(adminOverview.totalUsers, 3);
    assert.equal(adminOverview.users.filter((u) => u.role === 'admin').length, 1);
    assert.equal(adminOverview.users.some((u) => u.email === 'kanikecharankumar21@gmail.com' && u.role === 'admin'), true);
    assert.equal(adminOverview.users.some((u) => 'password_hash' in u), false);

    // Primary admin promotes two@gmail.com; promoted admin can view overview but cannot promote/demote others
    const grantRes = await fetch(`${baseUrl}/api/admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: primaryCookie },
      body: JSON.stringify({ email: 'two@gmail.com', action: 'grant' }),
    });
    assert.equal(grantRes.status, 200);

    const user2Overview = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: user2Cookie } });
    assert.equal(user2Overview.status, 200);
    const user2GrantAttempt = await fetch(`${baseUrl}/api/admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user2Cookie },
      body: JSON.stringify({ email: 'owner@gmail.com', action: 'grant' }),
    });
    assert.equal(user2GrantAttempt.status, 403);

    // Primary admin revokes two@gmail.com back to user
    const revokeRes = await fetch(`${baseUrl}/api/admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: primaryCookie },
      body: JSON.stringify({ email: 'two@gmail.com', action: 'revoke' }),
    });
    assert.equal(revokeRes.status, 200);
    const user2AfterRevoke = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: user2Cookie } });
    assert.equal(user2AfterRevoke.status, 403);

    // 7. Instagram OAuth redirect and disconnect flow
    await fetch(`${baseUrl}/api/instagram/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `chatagent_session=${encodeURIComponent(ownerCookie)}`,
      },
      body: JSON.stringify({ metaAppId: '123456', appSecret: 'sec123' }),
    });
    const igOAuth = await fetch(`${baseUrl}/api/instagram/oauth/start`, {
      redirect: 'manual',
      headers: { Cookie: `chatagent_session=${encodeURIComponent(ownerCookie)}` },
    });
    assert.equal(igOAuth.status, 302);
    assert.ok(igOAuth.headers.get('location')?.includes('api.instagram.com') || igOAuth.headers.get('location')?.includes('instagram.com/oauth/authorize'));
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Account registration, logout/re-login, and workspace state persist across server restarts', async () => {
  const dir = makeTmpDir();
  let srv = createAppServer({ dataDir: dir, port: 0, requireAuth: 'auto' });
  let port = await srv.start();
  let baseUrl = `http://127.0.0.1:${port}`;

  try {
    // User 1 registers
    const r1 = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice',
        email: 'alice@gmail.com',
        password: 'alicePassword1',
        confirmPassword: 'alicePassword1',
      }),
    });
    assert.equal(r1.status, 201);
    const c1 = r1.headers.get('set-cookie').split(';')[0];

    // User 1 saves a friend, then logs out
    await fetch(`${baseUrl}/api/filters/toggle-friend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: c1 },
      body: JSON.stringify({ identifier: '919988776655', enabled: true }),
    });
    await fetch(`${baseUrl}/auth/logout`, { method: 'POST', headers: { Cookie: c1 } });

    // User 2 can also register immediately (multi-user open by default)
    const r2 = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bob',
        email: 'bob@gmail.com',
        password: 'bobPassword2',
        confirmPassword: 'bobPassword2',
      }),
    });
    assert.equal(r2.status, 201);

    // Stop server completely and start a fresh instance on the same dataDir
    await srv.stop();
    srv = createAppServer({ dataDir: dir, port: 0, requireAuth: 'auto' });
    port = await srv.start();
    baseUrl = `http://127.0.0.1:${port}`;

    // Alice logs back in with her original credentials after restart
    const reLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@gmail.com', password: 'alicePassword1' }),
    });
    assert.equal(reLogin.status, 200);
    const reCookie = reLogin.headers.get('set-cookie').split(';')[0];
    const aliceState = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: reCookie } }).then((r) => r.json());
    assert.ok(aliceState.filters.allowlist.includes('919988776655'));
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

