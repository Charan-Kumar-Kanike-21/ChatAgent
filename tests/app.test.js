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
  // Also verifies altIds (e.g. LID <-> PN resolution) and unpausing on enable
  store.setChatPaused('whatsapp', '12345@lid', { paused: true, minutes: 10, reason: 'test' });
  store.upsertContacts([{ platform: 'whatsapp', chatId: '917777@s.whatsapp.net', displayName: 'Sam', phone: '917777' }]);
  assert.equal(store.isChatAllowed('whatsapp', '12345@lid', '', ['917777@s.whatsapp.net']), true);
  store.toggleSelectedFriend({ identifier: '12345@lid', chatId: '12345@lid', displayName: 'Sam', enabled: true });
  assert.equal(store.isChatPaused('whatsapp', '12345@lid'), false);
  store.toggleSelectedFriend({ identifier: 'Sam', chatId: '917777@s.whatsapp.net', displayName: 'Sam', enabled: false });
  assert.equal(store.isChatAllowed('whatsapp', '917777@s.whatsapp.net', 'Sam'), false);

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
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
