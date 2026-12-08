// Multilingual (English, Hindi/Hinglish, Telugu/Tenglish) shortcut dictionary & intent classifier

export const SHORTCUT_GLOSSARY = {
  // English shortcuts
  wyd: 'what are you doing',
  wbu: 'what about you',
  hru: 'how are you',
  hyd: 'how are you doing',
  wru: 'where are you',
  gm: 'good morning',
  mrng: 'morning',
  gn: 'good night',
  gn8: 'good night',
  sd: 'sweet dreams',
  tc: 'take care',
  rn: 'right now',
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  tdy: 'today',
  ytd: 'yesterday',
  idk: "i don't know",
  idc: "i don't care",
  ikr: 'i know right',
  imo: 'in my opinion',
  imho: 'in my opinion',
  tbh: 'to be honest',
  ngl: 'not gonna lie',
  fr: 'for real',
  nvm: 'never mind',
  omw: 'on my way',
  brb: 'be right back',
  gtg: 'got to go',
  g2g: 'got to go',
  ttyl: 'talk to you later',
  ty: 'thank you',
  thx: 'thanks',
  thnx: 'thanks',
  tq: 'thank you',
  np: 'no problem',
  yw: "you're welcome",
  sry: 'sorry',
  srry: 'sorry',
  pls: 'please',
  plz: 'please',
  clg: 'college',
  cls: 'class',
  xam: 'exam',
  xm: 'exam',
  asap: 'as soon as possible',
  msg: 'message',
  txt: 'text',
  bday: 'birthday',
  wknd: 'weekend',
  abt: 'about',
  bcz: 'because',
  bcoz: 'because',
  cmg: 'coming',
  gng: 'going',
  wtg: 'waiting',
  w8: 'wait',
  vc: 'video call',
  k: 'okay',
  kk: 'okay',
  u: 'you',
  ur: 'your',
  r: 'are',
  y: 'why',

  // Hindi / Hinglish shortcuts
  kkrh: 'kya kar rahe ho',
  kkr: 'kya kar rahe ho',
  kh: 'kya haal',
  kdr: 'kidhar',
  kidr: 'kidhar',
  kidhr: 'kidhar',
  kha: 'kahan',
  kaha: 'kahan',
  kb: 'kab',
  kyu: 'kyun',
  kyon: 'kyun',
  q: 'kyun',
  nhi: 'nahi',
  nai: 'nahi',
  hn: 'haan',
  haa: 'haan',
  tk: 'theek',
  thk: 'theek',
  thik: 'theek',
  bta: 'bata',
  btao: 'batao',
  chl: 'chal',
  chlo: 'chalo',
  kl: 'kal',
  abi: 'abhi',
  mtlb: 'matlab',
  smjh: 'samajh',
  pta: 'pata',
  mst: 'mast',
  kr: 'kar',
  rha: 'raha',
  rhi: 'rahi',
  yr: 'yaar',
  bhaii: 'bhai',

  // Telugu / Tenglish shortcuts
  em: 'emi',
  chstnav: 'chestunnav',
  chstnv: 'chestunnav',
  chestunav: 'chestunnav',
  chesthunav: 'chesthunnav',
  chestnv: 'chestunnav',
  dng: 'doing',
  ekd: 'ekkada',
  ekda: 'ekkada',
  ekada: 'ekkada',
  elunnav: 'ela unnav',
  unav: 'unnav',
  bgnva: 'bagunnava',
  bagunava: 'bagunnava',
  baunnava: 'bagunnava',
  epd: 'eppudu',
  epudu: 'eppudu',
  endk: 'enduku',
  endhuku: 'enduku',
  evr: 'evaru',
  ent: 'enti',
  entii: 'enti',
  avnu: 'avunu',
  avn: 'avunu',
  avunaa: 'avuna',
  ldu: 'ledu',
  led: 'ledu',
  ledhu: 'ledu',
  und: 'undi',
  undhi: 'undi',
  chepu: 'cheppu',
  chpu: 'cheppu',
  chep: 'cheppu',
  chd: 'chudu',
  rpu: 'repu',
  ipd: 'ippudu',
  ipudu: 'ippudu',
  prldu: 'parledu',
  parledhu: 'parledu',
  sre: 'sare',
  okley: 'okay',
  machidhi: 'manchidi',
  telidhu: 'telidu',
  thelidhu: 'telidu',
  theliyadu: 'telidu',
  tinnava: 'thinnava',
  tinava: 'thinnava',
  tinna: 'thinna',
  raaa: 'ra',
  mawa: 'mama',
  mava: 'mama',
  annai: 'anna',
};

const TELUGU_MARKERS = [
  'em', 'emi', 'emiti', 'enti', 'ela', 'ekkada', 'ekada', 'ekd', 'eppudu', 'epudu', 'epd',
  'enduku', 'endhuku', 'endk', 'evaru', 'cheppu', 'chepu', 'chpu', 'chesthunnav', 'chestunnav',
  'chstnav', 'chstnv', 'chestunav', 'chesthunav', 'unnav', 'unnava', 'unna', 'bagunnava',
  'bagunava', 'baunnava', 'bgnva', 'avuna', 'avunu', 'avnu', 'ledu', 'ledhu', 'ldu',
  'undi', 'undhi', 'thinnava', 'tinnava', 'tinava', 'thinna', 'tinna', 'padukunnava', 'paduko',
  'nidra', 'vastha', 'vastunna', 'ostha', 'veltha', 'velthunna', 'podaam', 'potham', 'chudu',
  'chustha', 'chestha', 'rey', 'ra', 'raaa', 'mava', 'mawa', 'mama', 'sare', 'sre', 'ippudu',
  'ipudu', 'ipd', 'repu', 'rpu', 'ninna', 'eeroju', 'eroju', 'ivala', 'telidu', 'telidhu',
  'thelidhu', 'parledu', 'parledhu', 'manchidi', 'machidhi', 'bagundi', 'bagundhi', 'keka',
  'thop', 'emo', 'emoo', 'aithe', 'ayithe', 'inka', 'ika', 'chadhuvu', 'chaduvu', 'nuvvu', 'nuv',
  'nenu', 'nen', 'naaku', 'naku', 'neeku', 'niku', 'manam', 'kadha', 'kada', 'ga', 'ani',
];

const HINDI_MARKERS = [
  'kya', 'kkrh', 'kkr', 'kaise', 'kaisa', 'kaisi', 'kese', 'kidhar', 'kidr', 'kdr', 'kaha',
  'kahan', 'kha', 'kab', 'kb', 'kyu', 'kyun', 'kyon', 'kuch', 'koi', 'kar', 'kr', 'rha', 'rhi',
  'raha', 'rahi', 'rahe', 'haal', 'hai', 'hain', 'ho', 'hu', 'hun', 'hoon', 'haan', 'ha', 'haa',
  'hn', 'nahi', 'nhi', 'nai', 'acha', 'accha', 'achha', 'theek', 'thik', 'tk', 'thk', 'bata',
  'batao', 'bta', 'btao', 'bol', 'bolo', 'chal', 'chalo', 'chl', 'chlo', 'aaja', 'aja', 'abhi',
  'abi', 'kal', 'kl', 'aaj', 'yaar', 'yr', 'bhai', 'bhaii', 'matlab', 'mtlb', 'samajh', 'smjh',
  'pata', 'pta', 'khana', 'khaya', 'sone', 'soja', 'neend', 'padhai', 'mast', 'mst', 'badiya',
  'badhiya', 'sahi', 'tum', 'tu', 'mein', 'main', 'hum', 'mera', 'tera', 'apna', 'bhej', 'dekh',
];

export function expandShortcuts(text) {
  const raw = String(text || '').trim();
  const tokens = raw.split(/(\s+)/);
  const expandedTokens = [];
  const decodedNotes = [];

  for (const tok of tokens) {
    if (/^\s+$/.test(tok)) {
      expandedTokens.push(tok);
      continue;
    }
    const stripped = tok.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    const replacement = SHORTCUT_GLOSSARY[stripped];
    if (replacement) {
      expandedTokens.push(replacement);
      if (stripped.length >= 2 && replacement !== stripped) {
        decodedNotes.push(`"${stripped}" = "${replacement}"`);
      }
    } else {
      expandedTokens.push(tok);
    }
  }

  return {
    expanded: expandedTokens.join(''),
    decodedNotes: [...new Set(decodedNotes)],
  };
}

export function detectLanguage(text) {
  const raw = String(text || '');
  if (/[\u0C00-\u0C7F]/.test(raw)) return 'te';
  if (/[\u0900-\u097F]/.test(raw)) return 'hi';

  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let teScore = 0;
  let hiScore = 0;

  const teSet = new Set(TELUGU_MARKERS);
  const hiSet = new Set(HINDI_MARKERS);

  for (const w of words) {
    if (teSet.has(w)) teScore += w.length >= 3 ? 2 : 1;
    if (hiSet.has(w)) hiScore += w.length >= 3 ? 2 : 1;
  }

  if (teScore > hiScore && teScore >= 2) return 'te';
  if (hiScore > teScore && hiScore >= 2) return 'hi';
  // Single strong marker fallback
  if (teScore >= 1 && words.length <= 3 && hiScore === 0) return 'te';
  if (hiScore >= 1 && words.length <= 3 && teScore === 0) return 'hi';
  return 'en';
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function classifyIntent(rawText, expandedText) {
  const combined = `${rawText} ${expandedText}`.toLowerCase();

  if (/\b(good morning|gm|mrng|suprabhat|shubhodayam)\b/.test(combined)) return 'good_morning';
  if (/\b(good night|gn|gn8|sweet dreams|shubh ratri|paduko|soja|so jao)\b/.test(combined)) return 'good_night';
  if (/\b(thank you|thanks|thx|thnx|tq|ty|shukriya|dhanyavaad|dhanyawad)\b/.test(combined)) return 'thanks';
  if (/\b(sorry|sry|srry|maaf|kshaminchu)\b/.test(combined)) return 'sorry';

  if (/\b(how are you|how you doing|hru|hyd|kaise ho|kaisa hai|kaisi ho|kese ho|kya haal|ela unnav|ela unav|elunnav|bagunnava|bagunava|baunnava|bgnva)\b/.test(combined)) {
    return 'how_are_you';
  }
  if (/\b(what are you doing|wyd|kya kar rahe|kkrh|kkr|em chesthunnav|em chestunnav|em chestunav|em chstnav|em chstnv|em doing|em dng|emi chestunnav|em ches)\b/.test(combined)) {
    return 'what_doing';
  }
  if (/\b(where are you|wru|kidhar|kahan ho|kaha ho|kha ho|ekkada|ekada|ekd|ekda)\b/.test(combined)) {
    return 'where_are_you';
  }
  if (/\b(thinnava|tinnava|tinava|khana|khaya|lunch|dinner|breakfast|tiffin|bojanam|hungry|aakali|bhook)\b/.test(combined)) {
    return 'food';
  }
  if (/\b(exam|xam|xm|college|clg|class|cls|assignment|lab|record|notes|pdf|study|padhai|chadhuvu|chaduvu|chadhuvuthunnava|mid|sem)\b/.test(combined)) {
    return 'study_college';
  }
  if (/\b(free|plan|meet|hangout|movie|film|cinema|coffee|chai|tea|game|bgmi|valorant|cricket|podaam|veldam|chalte|chalo|aaja|aja|wanna)\b/.test(combined)) {
    return 'plans';
  }
  if (/\b(on my way|omw|coming|vastha|ostha|vastunna|aa raha|aa rha|kab aaoge|eppudu vasthav|epudu|waiting|wtg|w8|wait|fast|jaldi|twaraga)\b/.test(combined)) {
    return 'coming_wait';
  }
  if (/\b(call|vc|video call|phone|ring|busy|ttyl|brb|gtg|later|talk later|cal)\b/.test(combined)) {
    return 'call_busy';
  }
  if (/\b(help|doubt|send|bhej|bhejo|pampu|pampinchu|link|file|photo|pic)\b/.test(combined)) {
    return 'help_send';
  }
  if (/\b(what about you|wbu|tum batao|nuvvu|nuv|tum)\b/.test(combined) && combined.trim().length <= 28) {
    return 'wbu';
  }
  if (/\b(tired|bored|bore|sad|stress|tension|sleepy|nidra|neend|thak)\b/.test(combined)) {
    return 'mood_low';
  }
  if (/\b(lol|lmao|haha|hahaha|super|keka|thop|mass|mast|badhiya|badiya|awesome|nice|cool|congrats|bagundi|bagundhi)\b/.test(combined)) {
    return 'positive_reaction';
  }
  if (/^(hi+|hey+|hello+|yo+|yoo+|sup+|wassup+|namaste|namaskaram|hii+|heyy+|oye|oy+|bro|bhai|mava|mama|rey|re|ra|em ra|aur bhai)[!.\s]*$/i.test(combined.trim())) {
    return 'greeting';
  }
  if (/^(ok|okay|kk|k|hm+|hmm+|ha+|haa+|haan|hn|avnu|avunu|avuna|sare|sre|accha|acha|theek|thik|done|alright|cool|manchidi|machidhi)[!.\s]*$/i.test(combined.trim())) {
    return 'ack';
  }
  if (/^(no|nope|nah|nhi|nahi|nai|ledu|ledhu|ldu|idk|emo|telidu|telidhu|theliyadu)[!.\s]*$/i.test(combined.trim())) {
    return 'negation';
  }
  if (/\?$/.test(rawText.trim()) || /\b(why|what|when|who|how|kyu|kyun|kya|kab|kaun|kaise|enduku|enti|eppudu|evaru|ela)\b/.test(combined)) {
    return 'question_general';
  }
  return 'general';
}

export function generateAccurateOfflineReply({ rawText, history = [], knowledge = [], examples = [], splitMessages = false }) {
  const { expanded } = expandShortcuts(rawText);
  const lang = detectLanguage(rawText);
  const intent = classifyIntent(rawText, expanded);

  // Check for strong knowledge base hit if friend is asking something specific
  const lowerExp = expanded.toLowerCase();
  const kbMatch = knowledge.find((k) => {
    const words = `${k.title} ${k.content}`.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
    const hits = words.filter((w) => lowerExp.includes(w));
    return hits.length >= 2;
  });
  if (kbMatch && (intent === 'question_general' || intent === 'what_doing' || intent === 'plans')) {
    return kbMatch.content;
  }

  // Check if a trained example matches very closely (using expanded text too!)
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const qNorm = norm(expanded);
  const rawNorm = norm(rawText);
  const exactEx = examples.find((ex) => {
    const eNorm = norm(expandShortcuts(ex.friend).expanded);
    return eNorm === qNorm || eNorm === rawNorm;
  });
  if (exactEx) return exactEx.reply;

  const responses = {
    en: {
      greeting: ['Hey! What’s up?', 'Yo! How’s it going?', 'Hey there, what’s the scene?'],
      good_morning: ['Good morning! Have a good day ahead.', 'Morning! What’s the plan today?'],
      good_night: ['Good night! Sleep well.', 'Night! Catch you tomorrow.'],
      how_are_you: ['Doing good! How about you?', 'All good here, how are things with you?'],
      what_doing: ['Just wrapping up some work/study stuff at home. What are you up to?', 'Nothing much, just chilling for a bit. You?'],
      where_are_you: ['At home right now. Need something?', 'Around my place right now—what’s up?'],
      food: ['Yeah I ate! Did you eat yet?', 'Not yet, about to grab something soon. You?'],
      study_college: ['Still got a bunch to cover honestly 😭 how’s your prep going?', 'Going okay so far—which topic/subject are you on?'],
      plans: ['Sounds good! What time were you thinking?', 'Could work—let me check my schedule and confirm in a bit.'],
      coming_wait: ['Give me a few mins, almost ready!', 'On it—will be there/update you shortly.'],
      call_busy: ['A bit tied up right now, can we talk in a little bit?', 'Give me a few mins and I’ll get back to you!'],
      help_send: ['Sure, let me check and send it to you shortly.', 'Got it—give me a minute, I’ll check on that.'],
      wbu: ['Same here mostly, just taking it easy right now.', 'All good on my side too!'],
      mood_low: ['Take a quick break and get some rest, don’t stress too much.', 'Been a long day huh? Rest up for a bit.'],
      positive_reaction: ['Haha right?!', 'Nice!! Glad to hear that.'],
      thanks: ['No problem at all!', 'Anytime!'],
      sorry: ['No worries at all, it’s totally fine.', 'All good, don’t sweat it!'],
      ack: ['Got it!', 'Cool, sounds good.'],
      negation: ['Okay no worries.', 'Gotcha, all good then.'],
      question_general: ['Not 100% sure right now—let me check and tell you in a bit.', 'Wait let me double check that and get back to you.'],
      general: ['Gotcha! Tell me more.', 'Makes sense—what happened next?'],
    },
    hi: {
      greeting: ['Haan bol bhai, kya haal?', 'Hey! Kya scene hai?'],
      good_morning: ['Good morning bhai! Aaj ka kya plan hai?', 'Morning! Sab badhiya?'],
      good_night: ['Good night bhai, soja aaram se!', 'Shubh ratri, kal baat karte hain.'],
      how_are_you: ['Main badhiya hu yaar, tu bata kaisa hai?', 'Sab mast chal raha hai, tera kya haal?'],
      what_doing: ['Bas ghar pe hu, thoda kaam/padhai kar raha tha. Tu kya kar raha hai?', 'Kuch khaas nahi, bas chill kar raha hu. Tu bata?'],
      where_are_you: ['Abhi toh ghar pe hi hu. Koi kaam tha kya?', 'Yahipe hu aas paas, bol kya hua?'],
      food: ['Haan maine kha liya, tune khaya?', 'Abhi nahi khaya yaar, thodi der mein khaunga. Tune?'],
      study_college: ['Padhai chal rahi hai thodi bahut 😭 teri prep kaisi chal rahi?', 'Haan bas wahi dekh raha hu—kaunsa topic kar raha hai?'],
      plans: ['Sahi hai! Kitne baje ka plan hai?', 'Dekhta hu yaar, thodi der mein confirm batata hu.'],
      coming_wait: ['Bas 5-10 min de, aa raha hu!', 'Haan bas nikal raha hu, thoda wait kar.'],
      call_busy: ['Abhi thoda busy hu yaar, thodi der mein call/text karu?', 'Bas 10 min de, free hoke baat karta hu.'],
      help_send: ['Haan ruk, check karke abhi bhejta hu.', 'Theek hai, ek min de dekh ke batata hu.'],
      wbu: ['Bas yahan bhi sab theek chal raha hai.', 'Mera bhi same hi scene hai yaar.'],
      mood_low: ['Thoda aaram kar le bhai, zyada tension mat le.', 'Haan yaar aaj thakan ho gayi hogi, thoda rest kar le.'],
      positive_reaction: ['Haha sahi hai yaar!', 'Mast!! Badhiya hai bhai.'],
      thanks: ['Koi baat nahi bhai, anytime!', 'Are bilkul, no problem!'],
      sorry: ['Koi baat nahi yaar, chill kar.', 'Are it’s okay, koi tension nahi.'],
      ack: ['Haan theek hai!', 'Done bhai, sahi hai.'],
      negation: ['Achha koi baat nahi.', 'Theek hai samajh gaya.'],
      question_general: ['Abhi pakka nahi pata yaar, check karke batata hu.', 'Ruk thodi der mein confirm karke batata hu.'],
      general: ['Achha sahi hai, phir kya hua?', 'Haan samjha, aage bata.'],
    },
    te: {
      greeting: ['Cheppu mama, em sangathi?', 'Hii! Enti visheshalu?'],
      good_morning: ['Good morning ra! Em plan eeroju?', 'Morning! Bagunnava?'],
      good_night: ['Good night ra, paduko inka!', 'Sare mari, good night! Repu matladudam.'],
      how_are_you: ['Nenu bagunna ra, nuvvu ela unnav?', 'All good mava, nuvvu bagunnava?'],
      what_doing: ['Em ledu ra, intlo ne unna konchem pani chuskuntunna. Nuvvu em chesthunnav?', 'Just ala chill avthunna, nuvvu em chesthunnav?'],
      where_are_you: ['Intlo ne unna ippudu. Emanna pani unda?', 'Ikkade unna ra, cheppu emaindi?'],
      food: ['Ha thinna ra, nuvvu thinnava?', 'Inka ledu ra, konchem sepatlo thinta. Nuvvu?'],
      study_college: ['Chadhuvuthunna konchem konchem 😭 nee prep ela nadusthundi?', 'Ha exam/class work eh chusthunna—nuvvu entha varaku chesav?'],
      plans: ['Sare bagundi! Entha time ki plan?', 'Ok ra, konchem chusi cheptha confirm ga.'],
      coming_wait: ['Oka 5-10 mins aagu, vasthunna!', 'Ha almost ready, konchem wait chey.'],
      call_busy: ['Ippudu konchem busy ga unna ra, konchem sepatlo call/msg cheyana?', 'Oka 10 mins aagu, free ayyaka matladatha.'],
      help_send: ['Ha aagu, chusi ippude pampistha.', 'Sare oka min aagu, check chesi cheptha.'],
      wbu: ['Nenu kuda anthe ra, ikkada kuda same scene.', 'Ikkada kuda antha bagundi!'],
      mood_low: ['Konchem rest teesko ra, ekkuva tension padaku.', 'Avunu ra alasi poyuntav, konchem sepu paduko/relax avvu.'],
      positive_reaction: ['Haha keka ra!', 'Super!! Bagundi ra.'],
      thanks: ['Parledu le ra, anytime!', 'Are chill, no problem!'],
      sorry: ['Parledu ra, lite teesko.', 'Em kaadu le, all good!'],
      ack: ['Sare ok ra!', 'Done, alaage cheddam.'],
      negation: ['Sare parledu le.', 'Oh ok, got it ra.'],
      question_general: ['Ippudu exact ga telidu ra, konchem sepatlo chusi cheptha.', 'Aagu oka sari check chesi cheptha neeku.'],
      general: ['Avuna, tarvata emaindi?', 'Oh nice, inka cheppu!'],
    },
  };

  // Context-aware follow-up if friend asks "wbu?" / "nuvvu?" / "tum?"
  if (intent === 'wbu' && history.length > 0) {
    const lastFriend = [...history].reverse().find((m) => m.role === 'friend')?.text || '';
    if (/eat|food|khana|tinnava|thinnava|lunch|dinner/.test(lastFriend.toLowerCase())) {
      return lang === 'te' ? 'Ha nenu kuda thinna!' : lang === 'hi' ? 'Haan maine bhi kha liya!' : 'Yeah I ate too!';
    }
  }

  const bucket = responses[lang] || responses.en;
  const reply = pick(bucket[intent] || bucket.general);
  if (splitMessages && reply.includes('—')) {
    return reply.split('—').map((s) => s.trim()).join(' ||| ');
  }
  return reply;
}
