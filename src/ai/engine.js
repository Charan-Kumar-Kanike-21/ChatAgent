import {
  expandShortcuts,
  detectLanguage,
  generateAccurateOfflineReply,
} from './multilingual.js';

function tokenize(text) {
  const { expanded } = expandShortcuts(text);
  return String(`${text || ''} ${expanded}`)
    .toLowerCase()
    .replace(/[^a-z0-9\s\u0900-\u097F\u0C00-\u0C7F]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function scoreOverlap(queryTokens, docText) {
  if (!queryTokens.length) return 0;
  const docTokens = new Set(tokenize(docText));
  let hits = 0;
  for (const t of queryTokens) {
    if (docTokens.has(t)) hits += 1;
  }
  return hits / Math.sqrt(docTokens.size + 1);
}

export function retrieveRelevantKnowledge(knowledgeList, queryText, limit = 4) {
  const qTokens = tokenize(queryText);
  if (!knowledgeList?.length) return [];
  const scored = knowledgeList.map((item, idx) => ({
    item,
    score: scoreOverlap(qTokens, `${item.title} ${item.content}`) + (idx === 0 ? 0.02 : 0),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

export function selectFewShotExamples(examples, queryText, limit = 6) {
  if (!examples?.length) return [];
  const qTokens = tokenize(queryText);
  const scored = examples.map((ex, idx) => ({
    ex,
    score: scoreOverlap(qTokens, `${ex.friend} ${ex.reply} ${ex.tag}`) + Math.max(0, 0.05 - idx * 0.005),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.ex);
}

export function buildHumanSystemPrompt({ persona, knowledge, examples, friendName, platform, detectedLang }) {
  const emojiRules = {
    none: 'Do NOT use emojis.',
    light: 'Use emojis lightly and naturally when appropriate.',
    normal: 'Use emojis naturally like a normal person texting a friend.',
  };

  const lengthRule =
    persona.maxReplyLength === 'medium'
      ? 'Keep replies clear and concise (1 to 3 short sentences).'
      : 'Keep replies concise and natural like real texting (1 to 2 short sentences), while still answering the friend’s message accurately.';

  const splitRule = persona.splitMessages
    ? 'If a reply naturally fits two short back-to-back texts, you may separate them with `|||` (max 2 parts). Otherwise send a single clear message.'
    : 'Send your reply as a single text message without `|||`.';

  const lowercaseRule = persona.lowercaseMode
    ? 'Write mostly in casual lowercase.'
    : 'Use normal natural capitalization.';

  const langLabel =
    detectedLang === 'te'
      ? 'Telugu / Tenglish (reply naturally in Telugu/Tenglish matching their script/style)'
      : detectedLang === 'hi'
        ? 'Hindi / Hinglish (reply naturally in Hindi/Hinglish matching their script/style)'
        : 'English (or match whatever language the friend used)';

  const kbBlock = knowledge.length
    ? knowledge.map((k) => `- ${k.title}: ${k.content}`).join('\n')
    : '- No extra notes provided.';

  const exBlock = examples.length
    ? examples.map((ex) => `Friend: ${ex.friend}\nReply: ${ex.reply}`).join('\n\n')
    : '';

  return [
    `You are a friendly, normal human replying to "${friendName || 'a friend'}" on ${platform}.`,
    `PRIORITY #1 — ACCURACY & RELEVANCE: Understand the friend's exact message (including slang and texting shortcuts) and give a direct, relevant, natural reply to what they actually asked or said. Do NOT force mimicking weird quirks if it hurts clarity.`,
    `Never sound robotic, formal, or like customer support. Never use bullet points or markdown.`,
    ``,
    `LANGUAGES & SHORTCUTS YOU FLUENTLY UNDERSTAND AND REPLY IN:`,
    `- English + shortcuts: wyd, wbu, hru, gm, gn, rn, tmrw, idk, nvm, omw, brb, ttyl, ty, thx, sry, clg, cls, xm/xam, tq, kk, fr, tbh, etc.`,
    `- Hindi / Hinglish + shortcuts: kkrh/kkr (kya kar rahe ho), kh (kya haal), kha/kdr (kahan/kidhar), kb (kab), kyu/q (kyun), nhi/nai (nahi), hn/haa (haan), thk/tk (theek), bta/btao, chl/chlo, kl (kal), abi, mtlb, smjh, pta, mst, etc. (both Romanized & Devanagari).`,
    `- Telugu / Tenglish + shortcuts: em chstnv/chstnav/dng (what are you doing), ekd/ekada (where), ela unnav/bgnva/baunnava (how are you), epd/eppudu (when), endk/enduku (why), evr (who), avnu/avn (yes), ldu/led (no), und/undhi (have/there), chepu/chpu (tell), rpu (tomorrow), ipd (now), prldu (it's okay), sre (okay), thinnava/tinnava (ate?), paduko (sleep), etc. (both Romanized & Telugu script).`,
    `- Detected message language: ${langLabel}. Always match the friend's language and script naturally.`,
    ``,
    `STYLE PREFERENCES:`,
    persona.bio ? `- Context: ${persona.bio}` : '',
    persona.styleNotes ? `- Notes: ${persona.styleNotes}` : '',
    `- ${lengthRule}`,
    `- ${lowercaseRule}`,
    `- ${emojiRules[persona.emojiLevel] || emojiRules.normal}`,
    `- ${splitRule}`,
    ``,
    `CONTEXT / FACTS:`,
    kbBlock,
    exBlock ? `\nREFERENCE CONVERSATION EXAMPLES:\n${exBlock}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function postProcessReply(rawText, persona) {
  let text = String(rawText || '').trim();
  text = text.replace(/^(?:me|alex|ai|assistant|reply)\s*:\s*/i, '');
  text = text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
  text = text.replace(/^[-*•]\s+/gm, '');

  let parts = persona.splitMessages
    ? text
        .split('|||')
        .map((p) => p.trim())
        .filter(Boolean)
    : [text.replace(/\|\|\|/g, ' ').trim()];

  if (persona.splitMessages && parts.length === 1 && parts[0].length > 75) {
    const sentences = parts[0].split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sentences.length >= 2) {
      parts = [sentences[0], sentences.slice(1).join(' ')];
    }
  }

  parts = parts.slice(0, 2).map((part) => {
    let clean = part.trim();
    if (persona.lowercaseMode) {
      clean = clean
        .split(/(\s+)/)
        .map((tok) => (/^https?:\/\//i.test(tok) ? tok : tok.toLowerCase()))
        .join('');
    }
    return clean;
  });

  return parts.filter(Boolean);
}

async function callGemini({ apiKey, model, systemPrompt, history, userPrompt }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model || 'gemini-2.5-flash'
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  for (const msg of history) {
    contents.push({
      role: msg.role === 'me' ? 'model' : 'user',
      parts: [{ text: msg.text }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 180,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  if (!reply.trim()) throw new Error('Gemini returned an empty response.');
  return reply;
}

async function callOpenAI({ apiKey, baseUrl, model, systemPrompt, history, userPrompt }) {
  const cleanBase = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const messages = [{ role: 'system', content: systemPrompt }];
  for (const msg of history) {
    messages.push({
      role: msg.role === 'me' ? 'assistant' : 'user',
      content: msg.text,
    });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch(`${cleanBase}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'gpt-4o-mini',
      messages,
      temperature: 0.7,
      max_tokens: 180,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const reply = data?.choices?.[0]?.message?.content || '';
  if (!reply.trim()) throw new Error('OpenAI returned an empty response.');
  return reply;
}

async function callOllama({ ollamaUrl, model, systemPrompt, history, userPrompt }) {
  const cleanBase = String(ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const messages = [{ role: 'system', content: systemPrompt }];
  for (const msg of history) {
    messages.push({
      role: msg.role === 'me' ? 'assistant' : 'user',
      content: msg.text,
    });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch(`${cleanBase}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'llama3.2',
      messages,
      stream: false,
      options: { temperature: 0.7, num_predict: 180 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Ollama error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const reply = data?.message?.content || '';
  if (!reply.trim()) throw new Error('Ollama returned an empty response.');
  return reply;
}

export function computeTypingDelayMs(persona, replyText) {
  const minMs = Math.max(200, Number(persona.minDelaySec ?? 1.0) * 1000);
  const maxMs = Math.max(minMs, Number(persona.maxDelaySec ?? 3.5) * 1000);
  const lengthFactor = Math.min(1, String(replyText || '').length / 90);
  const jitter = (Math.random() - 0.5) * 500;
  return Math.round(Math.max(minMs, Math.min(maxMs, minMs + (maxMs - minMs) * lengthFactor + jitter)));
}

export async function generateHumanReply({ store, platform, chatId, friendName, incomingText }) {
  const { settings, persona, examples, knowledge } = store.state;
  const conv = store.getConversation(platform, chatId);
  const rawMsgs = conv?.messages || [];
  const history = rawMsgs.slice(-15, -1);

  const detectedLang = detectLanguage(incomingText);
  const { decodedNotes } = expandShortcuts(incomingText);
  const relevantKb = retrieveRelevantKnowledge(knowledge, incomingText, 4);
  const relevantExamples = selectFewShotExamples(examples, incomingText, 6);

  const systemPrompt = buildHumanSystemPrompt({
    persona,
    knowledge: relevantKb,
    examples: relevantExamples,
    friendName,
    platform,
    detectedLang,
  });

  const userPrompt = decodedNotes.length
    ? `${incomingText}\n[Shortcut guide: ${decodedNotes.slice(0, 6).join(', ')}]`
    : incomingText;

  let rawReply = '';
  let usedProvider = settings.provider;

  if (settings.provider === 'gemini' && settings.geminiApiKey) {
    rawReply = await callGemini({
      apiKey: settings.geminiApiKey,
      model: settings.geminiModel,
      systemPrompt,
      history,
      userPrompt,
    });
  } else if (settings.provider === 'openai' && settings.openaiApiKey) {
    rawReply = await callOpenAI({
      apiKey: settings.openaiApiKey,
      baseUrl: settings.openaiBaseUrl,
      model: settings.openaiModel,
      systemPrompt,
      history,
      userPrompt,
    });
  } else if (settings.provider === 'ollama') {
    rawReply = await callOllama({
      ollamaUrl: settings.ollamaUrl,
      model: settings.ollamaModel,
      systemPrompt,
      history,
      userPrompt,
    });
  } else {
    usedProvider = 'demo';
    rawReply = generateAccurateOfflineReply({
      rawText: incomingText,
      history,
      knowledge: relevantKb,
      examples: relevantExamples,
      splitMessages: persona.splitMessages,
    });
  }

  const bubbles = postProcessReply(rawReply, persona);
  const delayMs = computeTypingDelayMs(persona, bubbles.join(' '));

  return {
    bubbles,
    delayMs,
    provider: usedProvider,
    detectedLang,
  };
}
