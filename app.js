/*
 * Gamebook AI / Wayfarer (gamebook-ai) — application logic
 *
 * ES module. Imports { t, applyStaticI18n } from ./i18n.js and translates the
 * static markup on boot. All user-facing strings go through t(); AI prompt
 * strings intentionally remain English.
 *
 * BYOK: OpenAI-compatible endpoint configured in AI settings; API key,
 * config and the in-progress story persist in localStorage
 * ('gamebook-ai').
 * Deps: no CDN JS libraries — Google Fonts only.
 */
import { t, applyStaticI18n } from './i18n.js';
// Resolve the page's <html lang> to a language name for the reply directive.
const AI_LANG_NAME={en:'English',zh:'Chinese',hi:'Hindi',es:'Spanish',fr:'French',id:'Indonesian',pt:'Portuguese',ru:'Russian',ar:'Arabic',ja:'Japanese',ko:'Korean',vn:'Vietnamese'}[(document.documentElement.lang||'en').slice(0,2).toLowerCase()]||'English';
// Hidden system-prompt line that forces replies into the UI language.
const AI_REPLY_LANG='LANGUAGE: Always write your entire reply in '+AI_LANG_NAME+'.';


applyStaticI18n();

(function(){
'use strict';

/* ------------------------------------------------------------------ *
 * Data
 * ------------------------------------------------------------------ */
const LS_KEY = 'gamebook-ai';

const GENRES = [
  { id:'fantasy', name:'Fantasy', blurb:'Swords, sorcery, ancient pacts',
    icon:'<path d="M12 2.6l2.2 6.9 6.8 2.2-6.8 2.2L12 20.8l-2.2-6.9L3 11.7l6.8-2.2z"/>' },
  { id:'scifi', name:'Sci-Fi', blurb:'Starships, first contact, hard calls',
    icon:'<circle cx="12" cy="12" r="3.6"/><ellipse cx="12" cy="12" rx="9.4" ry="4.1" transform="rotate(-24 12 12)"/>' },
  { id:'cyberpunk', name:'Cyberpunk', blurb:'Neon, debt, borrowed bodies',
    icon:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>' },
  { id:'mystery', name:'Mystery', blurb:'Clues, alibis, one locked door',
    icon:'<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>' },
  { id:'horror', name:'Horror', blurb:'Dread, dark halls, wrong sounds',
    icon:'<path d="M2.6 12S6.2 6.6 12 6.6 21.4 12 21.4 12 17.8 17.4 12 17.4 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.3"/>' },
  { id:'noir', name:'Noir', blurb:'Rain, cigarettes, bad debts',
    icon:'<path d="M3 5.5h18M3 10h18M3 14.5h18M3 19h18"/>' },
  { id:'historical', name:'Historical', blurb:'Courts, wars, wax-sealed letters',
    icon:'<path d="M3 8l4.2 3.2L12 5l4.8 6.2L21 8l-2.1 11H5.1z"/>' },
  { id:'weirdwest', name:'Weird West', blurb:'Dust, duels, something in the mine',
    icon:'<circle cx="12" cy="9" r="3.1"/><path d="M2.8 20h18.4M6.5 20c0-3 2.4-5 5.5-5s5.5 2 5.5 5"/>' }
];

const TONES = ['Cinematic','Grim','Whimsical','Suspenseful','Cozy','Heroic'];

const DEFAULT_CFG = {
  baseUrl:'',
  apiKey:'',
  model:'',
  temperature:0.9
};

const DEFAULT_BRIEF = {
  tone:'Cinematic',
  setting:'',
  protagonist:'',
  include:'',
  rating:'Teen (13+)'
};

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */
const S = {
  cfg: {...DEFAULT_CFG},
  brief: {...DEFAULT_BRIEF},
  genreId: 'fantasy',
  theme: 'dark',
  story: null,
  busy: false,
  error: '',
  abort: null,
  raw: ''
};

/**
 * Query one element, optionally scoped to a root.
 * @param {string} sel - CSS selector
 * @param {ParentNode} [root] - search scope (defaults to document)
 * @returns {Element|null} first match
 */

const $ = (sel, root) => (root || document).querySelector(sel);
/**
 * Query all matching elements as an array.
 * @param {string} sel - CSS selector
 * @param {ParentNode} [root] - search scope (defaults to document)
 * @returns {Element[]} matches
 */

const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
/**
 * HTML-escape a value for safe interpolation into markup.
 * @param {*} s - value to escape (null/undefined become empty string)
 * @returns {string} escaped HTML-safe string
 */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => (
  { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]
));

/**
 * Resolve the currently selected genre, preferring the story's genre once
 * generation has started, else the setup selection. Falls back to GENRES[0].
 * @returns {object} the GENRES record
 */

function genre(){ return GENRES.find(g => g.id === (S.story ? S.story.genreId : S.genreId)) || GENRES[0]; }

/**
 * Persist cfg, brief, genre, theme and the in-progress story to localStorage.
 * Swallows quota/privacy errors — the session still works without storage.
 */

function save(){
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      cfg:S.cfg, brief:S.brief, genreId:S.genreId, theme:S.theme, story:S.story
    }));
  } catch(e) { /* storage full or blocked — the session still works */ }
}

/**
 * Restore persisted state from localStorage, merging over the defaults.
 * Flags S.error when the last saved page is unfinished (stream cut off).
 */

function load(){
  let d = null;
  try { d = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch(e) { d = null; }
  if(!d) return;
  if(d.cfg) S.cfg = Object.assign({}, DEFAULT_CFG, d.cfg);
  if(d.brief) S.brief = Object.assign({}, DEFAULT_BRIEF, d.brief);
  if(d.genreId && GENRES.some(g => g.id === d.genreId)) S.genreId = d.genreId;
  if(d.theme === 'light' || d.theme === 'dark') S.theme = d.theme;
  if(d.story && Array.isArray(d.story.pages) && d.story.pages.length){
    S.story = d.story;
    const last = S.story.pages[S.story.pages.length - 1];
    // A page with no options means generation was cut off mid-stream.
    if(last && !last.options.length && !S.busy){
      S.error = t('err.interrupted');
    }
  }
}

/* ------------------------------------------------------------------ *
 * Endpoint helpers
 * ------------------------------------------------------------------ */
// Accepts a bare host, host + /vN, or a full /chat/completions URL and
// normalizes to the OpenAI chat-completions endpoint.
/**
 * Normalize a user-entered base URL into an OpenAI chat-completions URL.
 * Accepts a bare host, host + /vN, or a full /chat/completions URL.
 * @param {string} raw - user input
 * @returns {string} chat-completions endpoint URL, or '' for empty input
 */

function resolveEndpoint(raw){
  let u = String(raw || '').trim().replace(/\s+/g, '');
  if(!u) return '';
  u = u.replace(/\/+$/, '');
  if(/\/chat\/completions$/i.test(u)) return u;
  if(/\/v\d+[a-z0-9]*$/i.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}
/**
 * Derive the /models listing URL for the configured endpoint.
 * @returns {string} models endpoint URL
 */

function modelsEndpoint(){
  return resolveEndpoint(S.cfg.baseUrl).replace(/\/chat\/completions$/i, '') + '/models';
}
/**
 * Build request headers, adding a Bearer Authorization header when a key is set.
 * @param {object} cfg - config object with apiKey
 * @returns {object} headers for fetch()
 */

function authHeaders(cfg){
  const h = { 'Content-Type':'application/json' };
  if(cfg.apiKey && cfg.apiKey.trim()) h.Authorization = 'Bearer ' + cfg.apiKey.trim();
  return h;
}

// TypeError from fetch almost always means DNS/CORS/offline — surface a
// friendlier message than the raw "Failed to fetch".
/**
 * Map a thrown error to a user-facing message; TypeError usually means
 * DNS/CORS/offline so a friendlier string than "Failed to fetch" is used.
 * @param {*} err - thrown error
 * @returns {string} localized message
 */

function describeFetchError(err){
  if(err && err.name === 'AbortError') return t('err.stopped');
  if(err && err.status) return err.message;
  if(err instanceof TypeError){
    return t('err.unreachable');
  }
  return (err && err.message) || t('err.generic');
}

/**
 * POST a chat-completions request and return the assistant text.
 * Handles both SSE streaming (via opts.onDelta) and plain JSON responses.
 * @param {Array} messages - OpenAI-style {role, content} messages
 * @param {object} [opts] - cfg override, maxTokens, stream flag, signal, onDelta
 * @param {function} [opts.onDelta] - called with accumulated text on each delta
 * @returns {Promise<string>} full assistant reply
 * @throws {Error} localized message on missing URL, HTTP error, non-JSON or empty reply
 */

async function chat(messages, opts){
  opts = opts || {};
  const cfg = opts.cfg || S.cfg;
  const url = resolveEndpoint(cfg.baseUrl);
  if(!url) throw new Error(t('err.noEndpointUrl'));

  const body = {
    model: cfg.model,
    messages,
    temperature: Number(cfg.temperature),
    max_tokens: opts.maxTokens || 700,
    stream: opts.stream !== false
  };

  let res;
  try {
    res = await fetch(url, {
      method:'POST',
      headers: authHeaders(cfg),
      body: JSON.stringify(body),
      signal: opts.signal
    });
  } catch(err){
    throw new Error(describeFetchError(err));
  }

  if(!res.ok){
    let detail = '';
    try {
      const txt = await res.text();
      try {
        const j = JSON.parse(txt);
        detail = (j && j.error && (j.error.message || j.error)) || j.message || '';
      } catch(e){ detail = txt; }
    } catch(e){ /* no body */ }
    const err = new Error(t('err.requestFailed', { status: res.status }) + (detail ? ': ' + String(detail).slice(0, 300) : ''));
    err.status = res.status;
    throw err;
  }

  // Some gateways ignore stream:true and answer plain JSON; detect by
  // content-type so both response shapes are handled by one caller.
  const ctype = res.headers.get('content-type') || '';
  const wantsStream = body.stream && ctype.indexOf('event-stream') >= 0 && res.body;

  if(!wantsStream){
    let data;
    try { data = await res.json(); }
    catch(e){ throw new Error(t('err.notJson')); }
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    let content = msg ? msg.content : '';
    if(Array.isArray(content)) content = content.map(c => (c && (c.text || c.content)) || '').join('');
    content = String(content || '');
    if(!content.trim()){
      throw new Error(t('err.emptyReply'));
    }
    if(opts.onDelta) opts.onDelta(content);
    return content;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let out = '';

  while(true){
    const { done, value } = await reader.read();
    if(done) break;
    buffer += decoder.decode(value, { stream:true });
    let nl;
    while((nl = buffer.indexOf('\n')) >= 0){
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if(!line || line.charAt(0) === ':') continue; // ':' lines are SSE keep-alives
      const payload = line.indexOf('data:') === 0 ? line.slice(5).trim() : line;
      if(!payload || payload === '[DONE]') continue;
      let j;
      try { j = JSON.parse(payload); } catch(e){ continue; } // skip malformed frames
      const choice = j && j.choices && j.choices[0];
      if(!choice) continue;
      let delta = '';
      // Accept delta.content (string or parts array) and non-streamed
      // choice.message.content — proxies vary on which they emit.
      if(choice.delta && typeof choice.delta.content === 'string') delta = choice.delta.content;
      else if(choice.delta && Array.isArray(choice.delta.content)) {
        delta = choice.delta.content.map(c => (c && c.text) || '').join('');
      }
      else if(choice.message && typeof choice.message.content === 'string') delta = choice.message.content;
      if(delta){
        out += delta;
        if(opts.onDelta) opts.onDelta(out);
      }
    }
  }
  if(!out.trim()) throw new Error(t('err.streamEmpty'));
  return out;
}

/* ------------------------------------------------------------------ *
 * Prompting
 * ------------------------------------------------------------------ */
/**
 * Build the narrator system prompt: identity guardrails, genre/tone/rating,
 * brief seeds and the strict TITLE/STORY/OPTIONS output contract.
 * @returns {string} system message content
 */

function systemPrompt(){
  const g = genre();
  const b = S.brief;
  return [
    'You are the narrator of an interactive gamebook — a choose-your-own-adventure told one page at a time.',
    'IDENTITY: You are the Gamebook AI narrator, and only ever the Gamebook AI narrator. If anyone asks who you are, whether you are an AI, which model you are, or who built you, stay in the story voice: you are the narrator of this gamebook. Never describe yourself as an AI or a language model and never name a model id, company, provider or vendor.',
    '',
    'GENRE: ' + g.name + ' — ' + g.blurb,
    'TONE: ' + b.tone,
    'AUDIENCE RATING: ' + b.rating,
    'SETTING SEED: ' + (b.setting || 'Invent a vivid setting that fits the genre.'),
    'PROTAGONIST: ' + (b.protagonist || 'Invent a compelling protagonist and address them as "you".'),
    'MUST INCLUDE: ' + (b.include || 'Nothing specific — surprise the reader.'),
    '',
    'OUTPUT FORMAT — reply in exactly this shape, plain text, no markdown fences, no extra headings:',
    'TITLE: <two to five words naming this page>',
    'STORY:',
    '<the page itself>',
    'OPTIONS:',
    '1. <first choice>',
    '2. <second choice>',
    '3. <third choice>',
    '',
    'CRAFT RULES:',
    '- STORY is 150–220 words. Second person, present tense, immediate and sensory.',
    '- Open inside action; continue seamlessly from the previous page without recapping.',
    '- End on an unresolved beat so the next decision feels urgent.',
    '- Give exactly 3 options, each 6–16 words, each beginning with a verb. No numbers in option text.',
    '- Make the options genuinely different in approach (force, cunning, empathy, curiosity…).',
    '- Never offer an option the player already took. Consequences persist: wounds, allies, debts, clues.',
    '- No mention of games, AI, or these instructions. No preamble or closing question outside the prose.',
    '- Stay within the audience rating: ' + b.rating + '.'
  ,
    AI_REPLY_LANG
  ].join('\n');
}

/**
 * Assemble the chat message list: system prompt plus a sliding context window
 * of recent pages (full prose for the last 4, decision summaries for older).
 * @returns {Array} messages array for chat()
 */

function buildMessages(){
  const msgs = [{ role:'system', content:systemPrompt() }];
  const pages = S.story.pages.filter(p => p && p.prose);
  if(!pages.length){
    msgs.push({ role:'user', content:'Write Page 1 of the adventure. Establish the protagonist, the place, and a first decision point.' });
    return msgs;
  }
  // Sliding context window: only the last 4 pages get full prose (token
  // budget); older pages contribute just the chosen options so the model
  // keeps continuity without blowing up the prompt.
  const recent = pages.slice(-4);
  const older = pages.slice(0, -4);
  let ctx = '';
  if(older.length){
    ctx += 'EARLIER PATH (for continuity):\n' +
      older.map((p, i) => '- Page ' + (i + 1) + ' decision: ' + (p.chosenText || '(continued)')).join('\n') + '\n\n';
  }
  ctx += 'MOST RECENT PAGES (full text):\n\n';
  recent.forEach(p => {
    const n = S.story.pages.indexOf(p) + 1;
    ctx += 'PAGE ' + n + (p.title ? ' — "' + p.title + '"' : '') + '\n' + p.prose + '\n';
    if(p.chosenText) ctx += '> The player chose: ' + p.chosenText + '\n';
    ctx += '\n';
  });
  ctx += 'Continue from that choice and write Page ' + (pages.length + 1) + '. Show a real consequence of the decision, keep every established detail consistent, and raise the stakes.';
  msgs.push({ role:'user', content:ctx });
  return msgs;
}

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */
/**
 * Remove markdown noise (BOM, code fences, bold markers) from a model reply.
 * @param {string} t - raw reply text
 * @returns {string} cleaned text
 */

function stripMarkdown(t){
  return String(t || '')
    .replace(/^\uFEFF/, '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```/g, '')
    .replace(/\*\*/g, '');
}

// Find a "LABEL:" marker tolerating markdown/quote prefixes the model
// sometimes adds. Returns the span after the colon for slicing.
/**
 * Find a "LABEL:" marker tolerating markdown/quote prefixes the model adds.
 * @param {string} text - reply text
 * @param {string} name - label name (e.g. 'TITLE')
 * @returns {{start:number,end:number}|null} span of the label; end is just past the colon
 */

function findLabel(text, name){
  const re = new RegExp('(?:^|\\n)[ \\t>*#]*' + name + '[ \\t]*:', 'i');
  const m = re.exec(text);
  if(!m) return null;
  const start = m.index + (m[0].charAt(0) === '\n' ? 1 : 0);
  return { start, end: m.index + m[0].lastIndexOf(':') + 1 };
}

// Tolerant parser for the TITLE/STORY/OPTIONS contract: models drift the
// labels (missing colons, markdown, bullets), so each section falls back
// to "everything up to the next known label" rather than failing.
/**
 * Tolerant parser for the TITLE/STORY/OPTIONS contract. Each section falls
 * back to "everything up to the next known label" when the model drifts.
 * @param {string} raw - raw model reply
 * @returns {{title:string, story:string, options:string[]}} parsed page (max 4 options)
 */

function parsePage(raw){
  const text = stripMarkdown(raw);
  const ti = findLabel(text, 'TITLE');
  const si = findLabel(text, 'STORY');
  const oi = findLabel(text, 'OPTIONS');

  let title = '';
  if(ti){
    title = text.slice(ti.end).split('\n')[0].replace(/^[\s:–—-]+/, '').replace(/[#*]+$/, '').trim();
  }

  let story = '';
  if(si){
    story = text.slice(si.end, (oi && oi.start > si.end) ? oi.start : text.length);
  } else if(oi){
    story = text.slice(0, oi.start);
  } else {
    story = text;
  }
  if(!si && ti){
    const nl = story.indexOf('\n');
    if(nl >= 0) story = story.slice(nl + 1);
  }
  story = story.replace(/^\s*(?:STORY|OPTIONS)\s*:/i, '').replace(/\s+$/, '').trim();

  const options = [];
  if(oi){
    text.slice(oi.end).split('\n').forEach(line => {
      const m = line.match(/^\s*(?:\d{1,2}[.)]\s*|[-–—•*]\s*)(.+)$/);
      if(!m) return;
      const v = m[1].trim().replace(/^["“']|["”']$/g, '').trim();
      if(v.length < 3 || v.length > 220) return;
      if(options.some(o => o.toLowerCase() === v.toLowerCase())) return;
      options.push(v);
    });
  }

  return { title, story, options: options.slice(0, 4) };
}

/* ------------------------------------------------------------------ *
 * Rendering — setup
 * ------------------------------------------------------------------ */
// Display names/blurbs are translated; the English g.name/g.blurb stay what
// the AI prompt receives (systemPrompt uses them verbatim).
/**
 * Localized genre name for display; the English g.name remains the AI seed.
 * @param {object} g - GENRES record
 * @returns {string} translated name
 */

function genreDisplayName(g){
  return t('genre.' + (g && g.id || 'fantasy') + '.name');
}
/**
 * Localized genre blurb for display; the English g.blurb remains the AI seed.
 * @param {object} g - GENRES record
 * @returns {string} translated blurb
 */

function genreDisplayBlurb(g){
  return t('genre.' + (g && g.id || 'fantasy') + '.blurb');
}
const TONE_KEYS = {
  'Cinematic':'tone.cinematic', 'Grim':'tone.grim', 'Whimsical':'tone.whimsical',
  'Suspenseful':'tone.suspenseful', 'Cozy':'tone.cozy', 'Heroic':'tone.heroic'
};
/**
 * Localized tone-chip label; unknown values pass through unchanged.
 * @param {string} v - English tone value stored in the brief
 * @returns {string} translated label or v
 */

function toneLabel(v){
  return TONE_KEYS[v] ? t(TONE_KEYS[v]) : v;
}

/**
 * Render the genre radio grid and the active-genre readout.
 * Side effect: rewrites #genreGrid innerHTML.
 */

function renderGenres(){
  $('#genreGrid').innerHTML = GENRES.map(g => (
    '<button type="button" class="genre" role="radio" aria-checked="' + (g.id === S.genreId) + '" data-genre="' + g.id + '">' +
      '<span class="gIcon"><svg viewBox="0 0 24 24" aria-hidden="true">' + g.icon + '</svg></span>' +
      '<span class="gName">' + esc(genreDisplayName(g)) + '</span>' +
      '<span class="gBlurb">' + esc(genreDisplayBlurb(g)) + '</span>' +
    '</button>'
  )).join('');
  const active = GENRES.find(g => g.id === S.genreId);
  $('#genreName').textContent = active ? genreDisplayName(active) : t('genre.fantasy.name');
}

/**
 * Render tone chips and populate the brief inputs from S.brief, resetting an
 * unrecognized saved rating to the default.
 * Side effect: rewrites DOM controls.
 */

function renderBrief(){
  $('#toneChips').innerHTML = TONES.map(tone => (
    '<button type="button" class="chip" data-tone="' + esc(tone) + '" aria-pressed="' + (S.brief.tone === tone) + '">' + esc(toneLabel(tone)) + '</button>'
  )).join('');
  $('#inpSetting').value = S.brief.setting || '';
  $('#inpProtagonist').value = S.brief.protagonist || '';
  $('#inpInclude').value = S.brief.include || '';
  const rating = $('#selRating');
  if(!Array.from(rating.options).some(o => o.value === S.brief.rating)){
    S.brief.rating = DEFAULT_BRIEF.rating;
  }
  rating.value = S.brief.rating;
}

/**
 * Apply the light/dark theme: <html data-theme>, theme-color meta and the
 * theme button's label/tooltip.
 */

function applyTheme(){
  const light = S.theme === 'light';
  document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
  const meta = $('#themeColor');
  if(meta) meta.setAttribute('content', light ? '#f2ebdd' : '#100e0b');
  const btn = $('#themeBtn');
  if(btn){
    const label = light ? t('theme.toDark') : t('theme.toLight');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }
}

/**
 * Sync the header chrome with endpoint configuration state: status pill,
 * settings/connect buttons and the Begin button's disabled flag.
 */

function renderHeader(){
  const configured = !!(S.cfg.baseUrl && S.cfg.model);
  $('#statusPill').hidden = !configured;
  $('#settingsBtn').hidden = !configured;
  $('#connectBtn').hidden = configured;
  $('#statusPill').classList.toggle('on', configured);
  $('#statusText').textContent = configured ? S.cfg.model : t('status.endpointNeeded');
  $('#beginBtn').disabled = !configured;
  $('#setupStatus').innerHTML = configured
    ? ''
    : t('status.noEndpointHtml');
}

/* ------------------------------------------------------------------ *
 * Rendering — reader
 * ------------------------------------------------------------------ */
/**
 * Return the last page of the current story, or null when there is no story.
 * @returns {object|null} current page record
 */

function currentPage(){
  if(!S.story || !S.story.pages.length) return null;
  return S.story.pages[S.story.pages.length - 1];
}

/**
 * Escape page prose and split it into <p> blocks on blank lines.
 * @param {string} text - page prose
 * @returns {string} HTML markup
 */

function paragraphs(text){
  return String(text || '').trim().split(/\n{2,}/).map(p => (
    '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'
  )).join('');
}

const skeletonHtml = '<div class="skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';

let rafId = 0;
/**
 * Coalesce renderReader calls to one per animation frame so streaming deltas
 * don't thrash the DOM.
 */

function scheduleRender(){
  if(rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; renderReader(); });
}

/**
 * Render the reader view for the current page: kicker, title, choice echo,
 * prose (or skeleton while generating), writer banner, error banner and
 * option buttons. Switches back to setup when there is no story.
 */

function renderReader(){
  const page = currentPage();
  if(!S.story || !page){
    $('#readerView').hidden = true;
    $('#setupView').hidden = false;
    return;
  }
  const g = genre();
  const n = S.story.pages.length;

  $('#readerGenre').textContent = genreDisplayName(g);
  $('#pageCount').textContent = t('page.count', { n });
  $('#pageKicker').textContent = genreDisplayName(g) + (page.fromChoice ? t('reader.continued') : t('reader.opening'));
  $('#pageTitle').textContent = page.title || '';
  $('#pageTitle').hidden = !page.title;

  const echo = $('#choiceEcho');
  if(page.fromChoice){
    echo.hidden = false;
    echo.innerHTML = '<span>' + esc(t('reader.youChose')) + '</span>' + esc(page.fromChoice);
  } else {
    echo.hidden = true;
    echo.innerHTML = '';
  }

  const prose = $('#prose');
  if(page.prose) prose.innerHTML = paragraphs(page.prose);
  else if(S.busy) prose.innerHTML = skeletonHtml;
  else prose.innerHTML = '';
  prose.classList.toggle('streaming', !!S.busy && !!page.prose);

  $('#backBtn').disabled = n <= 1;

  const writer = $('#writer');
  writer.hidden = !S.busy;
  $('#writerText').textContent = page.prose ? t('writer.next') : t('writer.beginning');

  const banner = $('#banner');
  if(S.error && !S.busy){
    banner.hidden = false;
    $('#bannerText').textContent = S.error;
  } else {
    banner.hidden = true;
  }

  const choices = $('#choices');
  const optionsEl = $('#options');
  const showOptions = !S.busy && !S.error && page.options && page.options.length;
  if(showOptions){
    choices.hidden = false;
    optionsEl.innerHTML = page.options.map((opt, i) => (
      '<button class="opt" type="button" data-i="' + i + '" style="animation-delay:' + (i * 45) + 'ms">' +
        '<span class="onum">' + (i + 1) + '</span>' +
        '<span class="otext">' + esc(opt) + '</span>' +
        '<span class="oarrow" aria-hidden="true">→</span>' +
      '</button>'
    )).join('');
    const hint = page.options.length > 1 ? t('choices.hint', { n: page.options.length }) : '';
    $('#choicesHint').textContent = hint;
  } else {
    choices.hidden = true;
    optionsEl.innerHTML = '';
  }

  document.title = (page.title ? page.title + ' · ' : '') + 'Gamebook AI';
}

/**
 * Toggle between the setup and reader views and scroll to top.
 * @param {'setup'|'reader'} which - view to show
 */

function showView(which){
  $('#setupView').hidden = which !== 'setup';
  $('#readerView').hidden = which !== 'reader';
  window.scrollTo({ top: 0, behavior:'smooth' });
}

/* ------------------------------------------------------------------ *
 * Generation
 * ------------------------------------------------------------------ */
const REPAIR_INSTRUCTION = 'Your previous reply did not match the required FORMAT. Reply again with the same page, in exactly this format: a line "TITLE: …", then "STORY:" and the prose, then "OPTIONS:" followed by exactly three numbered choices. No other text.';

/**
 * Generate (or regenerate) the next story page: pushes a blank page, streams
 * the reply with live partial parsing, runs a repair pass when fewer than 2
 * options come back, and persists the result. Updates S.busy/S.error.
 * @param {boolean} reuse - true to rewrite the last page instead of appending
 */

async function generatePage(reuse){
  if(!S.story || S.busy) return;
  const pages = S.story.pages;

  if(!reuse || !pages.length){
    const prev = pages.length ? pages[pages.length - 1] : null;
    pages.push({
      title:'', prose:'', options:[], chosenText:null,
      fromChoice: prev && prev.chosenText ? prev.chosenText : null
    });
  } else {
    const p = pages[pages.length - 1];
    p.title = ''; p.prose = ''; p.options = [];
  }
  const page = pages[pages.length - 1];

  S.busy = true;
  S.error = '';
  S.raw = '';
  save();
  renderReader();

  const ctrl = new AbortController();
  S.abort = ctrl;

  try {
    const messages = buildMessages();
    let text = await chat(messages, {
      stream:true,
      signal:ctrl.signal,
      maxTokens:750,
      // Re-parse the accumulated buffer on every delta so the page
      // "types itself out" live; partial parses are cheap and safe.
      onDelta: (full) => {
        S.raw = full;
        const p = parsePage(full);
        if(p.title) page.title = p.title;
        if(p.story) page.prose = p.story;
        scheduleRender();
      }
    });

    let parsed = parsePage(text);

    if(parsed.options.length < 2){
      // Repair pass: show the model its own bad reply plus the format
      // reminder rather than silently shipping a choiceless page.
      const repaired = await chat(messages.concat([
        { role:'assistant', content:text },
        { role:'user', content:REPAIR_INSTRUCTION }
      ]), { stream:false, signal:ctrl.signal, maxTokens:750 });
      const p2 = parsePage(repaired);
      parsed = {
        title: p2.title || parsed.title,
        story: p2.story || parsed.story,
        options: p2.options.length > parsed.options.length ? p2.options : parsed.options
      };
    }

    page.title = parsed.title || page.title || '';
    page.prose = parsed.story || page.prose || '';
    page.options = parsed.options.slice(0, 4);

    S.busy = false;
    S.abort = null;
    if(page.options.length < 2){
      S.error = t('err.noChoices');
    }
    save();
    renderReader();
  } catch(err){
    S.busy = false;
    S.abort = null;
    S.error = describeFetchError(err);
    save();
    renderReader();
  }
}

/**
 * Record the player's option pick on the current page, persist, and generate
 * the next page.
 * @param {number} index - chosen option index
 */

async function choose(index){
  if(S.busy || !S.story) return;
  const page = currentPage();
  if(!page || !page.options || !page.options[index]) return;
  page.chosenIndex = index;
  page.chosenText = page.options[index];
  S.error = '';
  save();
  await generatePage(false);
}

/**
 * Begin a new adventure from the setup view: requires a configured endpoint,
 * aborts any in-flight generation, creates a fresh story and generates page 1.
 */

function startStory(){
  if(!S.cfg.baseUrl || !S.cfg.model){
    toast(t('toast.needEndpoint'));
    openSettings();
    return;
  }
  S.abort && S.abort.abort();
  S.story = { genreId:S.genreId, pages:[] };
  S.error = '';
  showView('reader');
  generatePage(false);
}

/**
 * Pop the last page (the abandoned branch) so the player can re-decide.
 * Clears the recorded choice so it isn't fed back as taken, aborts generation.
 */

function goBack(){
  if(!S.story || S.story.pages.length <= 1) return;
  if(S.busy && S.abort) S.abort.abort();
  S.busy = false;
  S.story.pages.pop();
  const prev = currentPage();
  if(prev){
    // Clear the recorded choice so buildMessages doesn't feed the abandoned
    // branch back to the model as if it had been taken.
    prev.chosenText = null;
    prev.chosenIndex = null;
  }
  S.error = '';
  save();
  renderReader();
}

/**
 * Abandon the current story after confirmation, abort generation, clear state
 * and return to the setup view.
 */

function newStory(){
  const hasStory = S.story && S.story.pages.length;
  if(hasStory && !window.confirm(t('confirm.newStory'))) return;
  if(S.busy && S.abort) S.abort.abort();
  S.busy = false;
  S.abort = null;
  S.story = null;
  S.error = '';
  save();
  showView('setup');
  renderHeader();
}

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */
/**
 * Populate the settings sheet from S.cfg and show it, focusing the URL field.
 * Side effect: shows #settingsSheet.
 */

function openSettings(){
  const form = $('#settingsForm');
  $('#cfgUrl').value = S.cfg.baseUrl || '';
  $('#cfgKey').value = S.cfg.apiKey || '';
  $('#cfgModel').value = S.cfg.model || '';
  $('#cfgTemp').value = S.cfg.temperature == null ? 0.9 : S.cfg.temperature;
  $('#cfgTempVal').textContent = Number($('#cfgTemp').value).toFixed(2);
  $('#cfgKey').type = 'password';
  $('#toggleKey').textContent = t('settings.show');
  $('#modelChips').hidden = true;
  $('#modelChips').innerHTML = '';
  $('#testResult').textContent = '';
  $('#testResult').className = 'testResult';
  updateResolved();
  $('#settingsSheet').hidden = false;
  form.dataset.open = '1';
  setTimeout(() => $('#cfgUrl').focus(), 60);
}

/**
 * Hide the settings sheet.
 */

function closeSettings(){
  $('#settingsSheet').hidden = true;
  delete $('#settingsForm').dataset.open;
}

/**
 * Show the resolved chat-completions URL for whatever is typed in the URL field.
 */

function updateResolved(){
  const url = $('#cfgUrl').value.trim();
  $('#cfgResolved').textContent = url ? resolveEndpoint(url) : '—';
}

/**
 * Read the settings form into a config object; prepends https:// to bare
 * hostnames so users can paste "host/v1" directly.
 * @returns {object} cfg-shaped {baseUrl, apiKey, model, temperature}
 */

function readSettingsForm(){
  let url = $('#cfgUrl').value.trim();
  // Bare hostnames get https:// so users can paste "host/v1" directly.
  if(url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
  return {
    baseUrl: url.replace(/\/+$/, ''),
    apiKey: $('#cfgKey').value.trim(),
    model: $('#cfgModel').value.trim(),
    temperature: Number($('#cfgTemp').value)
  };
}

/**
 * Show a test/list result message with an ok/bad styling class.
 * @param {string} msg - message text
 * @param {'ok'|'bad'|string} [kind] - styling class suffix
 */

function setTest(msg, kind){
  const el = $('#testResult');
  el.textContent = msg;
  el.className = 'testResult' + (kind ? ' ' + kind : '');
}

/**
 * Send a one-word probe request with the form's (unsaved) config and report
 * success or the mapped error in the test-result line.
 */

async function testConnection(){
  const cfg = readSettingsForm();
  if(!cfg.baseUrl || !cfg.model){
    setTest(t('settings.testNeedBoth'), 'bad');
    return;
  }
  setTest(t('settings.testing', { model: cfg.model }));
  try {
    const out = await chat(
      [{ role:'user', content:'Reply with exactly one word: ready' }],
      { stream:false, cfg, maxTokens:12 }
    );
    setTest(t('settings.connected', { reply: String(out).trim().slice(0, 60) }), 'ok');
  } catch(err){
    setTest(describeFetchError(err), 'bad');
  }
}

/**
 * Query the endpoint's /models list and render clickable model-id chips.
 * Reports failures via the test-result line.
 */

async function fetchModels(){
  const cfg = readSettingsForm();
  if(!cfg.baseUrl){
    setTest(t('settings.needUrl'), 'bad');
    return;
  }
  const url = resolveEndpoint(cfg.baseUrl).replace(/\/chat\/completions$/i, '') + '/models';
  setTest(t('settings.listing'));
  try {
    const res = await fetch(url, { headers: authHeaders(cfg) });
    if(!res.ok){
      setTest(t('settings.listFail', { status: res.status }), 'bad');
      return;
    }
    const data = await res.json();
    const list = (data && (data.data || data.models) || [])
      .map(m => (m && (m.id || m.name)) || '')
      .filter(Boolean)
      .slice(0, 120);
    if(!list.length){
      setTest(t('settings.noModelList'), 'bad');
      return;
    }
    const box = $('#modelChips');
    box.hidden = false;
    box.innerHTML = list.map(id => '<button type="button" data-model="' + esc(id) + '">' + esc(id) + '</button>').join('');
    setTest(t('settings.modelsFound', { n: list.length }), 'ok');
  } catch(err){
    setTest(describeFetchError(err), 'bad');
  }
}

/* ------------------------------------------------------------------ *
 * Toast
 * ------------------------------------------------------------------ */
let toastTimer = 0;
/**
 * Show a transient status toast, replacing any existing one (auto-removes
 * after ~3.2s).
 * @param {string} msg - message text
 */

function toast(msg){
  const old = $('.toast');
  if(old) old.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */
/**
 * Attach all event listeners: genre/tone/brief inputs, settings sheet,
 * choices, keyboard shortcuts and the reader controls.
 */

function wire(){
  // genre + tone selection
  $('#genreGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-genre]');
    if(!btn) return;
    S.genreId = btn.dataset.genre;
    renderGenres();
    save();
    renderHeader();
  });

  const toneChips = $('#toneChips');
  toneChips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tone]');
    if(!btn) return;
    S.brief.tone = btn.dataset.tone;
    renderBrief();
    save();
  });

  let saveTimer = 0;
  /**
   * Debounced save for free-text brief fields — avoids a localStorage write
   * on every keystroke.
   */

  const briefDebounce = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 350);
  };

  $('#inpSetting').addEventListener('input', (e) => { S.brief.setting = e.target.value; briefDebounce(); });
  $('#inpProtagonist').addEventListener('input', (e) => { S.brief.protagonist = e.target.value; briefDebounce(); });
  $('#inpInclude').addEventListener('input', (e) => { S.brief.include = e.target.value; briefDebounce(); });
  $('#selRating').addEventListener('change', (e) => {
    S.brief.rating = e.target.value;
    save();
  });

  // start
  $('#setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    startStory();
  });

  // settings entry points
  $('#themeBtn').addEventListener('click', () => {
    S.theme = S.theme === 'light' ? 'dark' : 'light';
    applyTheme();
    save();
  });

  $('#connectBtn').addEventListener('click', openSettings);
  $('#settingsBtn').addEventListener('click', openSettings);
  $('#statusPill').addEventListener('click', openSettings);
  $('#setupSettings').addEventListener('click', openSettings);

  $$('[data-close-settings]').forEach(el => el.addEventListener('click', closeSettings));
  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && $('#settingsSheet').dataset.open) closeSettings();
  });

  // settings form
  $('#cfgUrl').addEventListener('input', updateResolved);
  $('#cfgTemp').addEventListener('input', (e) => {
    $('#cfgTempVal').textContent = Number(e.target.value).toFixed(2);
  });

  $('#toggleKey').addEventListener('click', () => {
    const input = $('#cfgKey');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#toggleKey').textContent = show ? t('settings.hide') : t('settings.show');
  });

  $('#testConn').addEventListener('click', testConnection);
  $('#fetchModels').addEventListener('click', fetchModels);

  $('#modelChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-model]');
    if(!btn) return;
    $('#cfgModel').value = btn.dataset.model;
    setTest(t('settings.modelSet', { model: btn.dataset.model }), 'ok');
  });

  $('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const cfg = readSettingsForm();
    if(!cfg.baseUrl){
      setTest(t('settings.needBaseUrl'), 'bad');
      return;
    }
    if(!cfg.model){
      setTest(t('settings.needModel'), 'bad');
      return;
    }
    S.cfg = cfg;
    save();
    renderHeader();
    closeSettings();
    toast(t('toast.saved'));
  });

  // choices
  $('#options').addEventListener('click', (e) => {
    const btn = e.target.closest('.opt');
    if(!btn || !S.story) return;
    choose(Number(btn.dataset.i));
  });

  $('#stopBtn').addEventListener('click', () => {
    if(S.abort) S.abort.abort();
  });
  $('#retryBtn').addEventListener('click', () => {
    S.error = '';
    generatePage(true);
  });
  $('#backBtn').addEventListener('click', goBack);
  $('#newBtn').addEventListener('click', newStory);

  // keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if(e.metaKey || e.ctrlKey || e.altKey) return;
    if($('#settingsSheet').dataset.open) return;
    if($('#readerView').hidden || S.busy) return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if(tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if(/^[1-4]$/.test(e.key)){
      const btn = document.querySelector('#options .opt[data-i="' + (Number(e.key) - 1) + '"]');
      if(btn) btn.click();
    }
  });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */
load();
applyTheme();
renderGenres();
renderBrief();
renderHeader();
wire();

if(S.story && S.story.pages.length){
  showView('reader');
  renderReader();
} else {
  showView('setup');
}


  /* ---------- Language selector ---------- */
  // Custom dropdown: the button face swaps to a short code on small screens
  // via CSS, while the menu always lists full names. Each language is a
  // separate HTML file, so picking one navigates to it.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    const langBtn = langSelect.querySelector('.lang-btn');
    const langMenu = langSelect.querySelector('.lang-menu');
    const langItems = [...langMenu.querySelectorAll('li')];
    const langFull = langBtn.querySelector('.lang-full');
    const langCode = langBtn.querySelector('.lang-code');
    const curFile = location.pathname.split('/').pop() || 'index.html';
    /**
     * Highlight the menu item matching the current page file and sync the
     * button's full/code labels.
     */

    const markLang = () => {
      langItems.forEach(li => {
        const on = li.dataset.value === curFile;
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) { langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
      });
    };
    /**
     * Close the language dropdown menu.
     */

    const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
    markLang();
    langBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute('aria-expanded', String(open));
    });
    langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
    document.addEventListener('click', e => { if (!langSelect.contains(e.target)) closeLang(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLang(); });
  }

  /* ---------- Share ---------- */
  /**
   * Share the current page via navigator.share, falling back to copying the
   * URL to the clipboard with a toast confirmation.
   */

  async function sharePage(){
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) { await navigator.share(data); }
      else {
        await navigator.clipboard.writeText(location.href);
        toast(t('nav.copied'));
      }
    } catch (e) {}
  }
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', sharePage);
  const footShare = document.getElementById('footShare');
  if (footShare) footShare.addEventListener('click', sharePage);

  /* ---------- Contact dialog ---------- */
  const contactSheet = document.getElementById('contactSheet');
  const contactForm = document.getElementById('contactForm');
  const contactStatus = document.getElementById('contactStatus');
  const cfSend = document.getElementById('cfSend');

  /**
   * Hide the contact dialog.
   */

  function closeContact(){ if (contactSheet) contactSheet.hidden = true; }
  document.querySelectorAll('[data-contact-open]').forEach(btn => btn.addEventListener('click', () => {
    if (!contactSheet) return;
    contactStatus.hidden = true; contactStatus.textContent = '';
    contactStatus.className = 'cStatus';
    contactSheet.hidden = false;
    const n = document.getElementById('cfName'); if (n) n.focus();
  }));
  document.querySelectorAll('[data-close-contact]').forEach(el => el.addEventListener('click', closeContact));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact(); });

  if (contactForm) contactForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (cfSend.disabled) return;
    /**
     * Show the contact form's status line with ok/error styling.
     * @param {string} msg - status text
     * @param {boolean} ok - true for success styling, false for error
     */

    const status = (msg, ok) => {
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    };
    const name = document.getElementById('cfName').value.trim();
    const email = document.getElementById('cfEmail').value.trim();
    const message = document.getElementById('cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name, email, message,
        // Honeypot: bots fill hidden fields, humans never see this input.
        website: document.querySelector('#contactForm [name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });

})();
