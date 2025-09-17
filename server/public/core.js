// core.js — cœur de l'app (sans DOM), ES module

/* =======================
   Constantes & Helpers purs
   ======================= */
export const MSG_OVERHEAD = 3;                 // surcoût approx. par message
export const SOFT_BUDGET_TOK = 6000;           // seuil de "résumé mémoire"
export const HISTORY_RECENT_KEEP = 12;         // nb. messages récents à garder
export const SUMMARY_MAX_CHARS = 1400;         // taille max du résumé mémoire
export const REQ_TIMEOUT_MS = 60000;           // timeout requêtes réseau

// ≈ estimation token (4 chars ≈ 1 token)
export const estTokensText = (t) => Math.ceil((t || '').trim().length / 4);

/* =======================
   EventBus minimal (pub/sub)
   ======================= */
const listeners = new Map(); // event -> Set<fn>

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => off(event, fn);
}
export function off(event, fn) {
  listeners.get(event)?.delete(fn);
}
export function emit(event, detail) {
  const subs = listeners.get(event);
  if (!subs || !subs.size) return;
  // microtask pour éviter la réentrance
  queueMicrotask(() => {
    subs.forEach((fn) => {
      try { fn(detail); } catch (e) { console.warn(`[bus] handler error for "${event}":`, e); }
    });
  });
}

/* =======================
   État central (store)
   ======================= */
export const state = {
  // conversation
  history: [],                       // [{ role: 'user'|'assistant'|'system', content }]
  lastSavedAt: 0,

  // configuration assistant
  systemPrompt: '',
  model: 'gpt-4o-mini',

  // API
  useProxy: true,
  apiKey: '',
  proxySecret: '',

  // mémoire locale
  mem: { enabled: true, summary: '' },

  // thème
  theme: 'dark', // 'light' | 'dark'

  // Brief (stockage pur — rendu dans brief.js)
  briefTemplate: [],
  briefParams: {
    userName: 'Alice',
    notes: '',
    targets: { sales: 180, visits: 900 },
    examples: ''
  }
};

/* =======================
   Persistance (localStorage)
   ======================= */
const LS_KEYS = {
  CORE: 'imchat_v2',
  MEMORY: 'imchat_memory',
  BRIEF_TPL: 'imchat_brief_tpl',
  BRIEF_PARAMS: 'imchat_brief_params',
  THEME: 'imchat_theme'
};

function safeParse(json, fallback) {
  try { return JSON.parse(json); } catch { return fallback; }
}
function lsGet(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch {/* ignore quota */}
}

/** Charge l'état depuis localStorage, applique TTL 24h à l'historique. */
function loadFromStorage() {
  const core = safeParse(lsGet(LS_KEYS.CORE, '{}'), {});
  const now = Date.now();
  const last = Number(core.historyAt || 0);
  const olderThan24h = !last || (now - last) > 24 * 3600 * 1000;

  state.history = olderThan24h ? [] : (core.history || []);
  state.systemPrompt = core.role || '';
  state.model = core.model || state.model;
  state.useProxy = typeof core.useProxy === 'boolean' ? core.useProxy : state.useProxy;
  state.apiKey = core.apiKey || '';
  state.proxySecret = core.proxySecret || '';

  const mem = safeParse(lsGet(LS_KEYS.MEMORY, '{}'), {});
  state.mem.enabled = typeof mem.enabled === 'boolean' ? mem.enabled : true;
  state.mem.summary = olderThan24h ? '' : (mem.summary || '');

  // thème
  const themePref =
    lsGet(LS_KEYS.THEME, '') ||
    ((typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark');
  state.theme = (themePref === 'light' || themePref === 'dark') ? themePref : 'dark';

  // brief
  const bt = safeParse(lsGet(LS_KEYS.BRIEF_TPL, '[]'), []);
  state.briefTemplate = Array.isArray(bt) ? bt : [];

  const bp = safeParse(lsGet(LS_KEYS.BRIEF_PARAMS, '{}'), {});
  state.briefParams = {
    userName: bp.userName ?? 'Alice',
    notes: bp.notes ?? '',
    targets: {
      sales: Number(bp?.targets?.sales ?? 180),
      visits: Number(bp?.targets?.visits ?? 900),
    },
    examples: bp.examples ?? ''
  };

  state.lastSavedAt = now;
}

/** Sauvegarde l'état courant. */
export function save() {
  lsSet(LS_KEYS.CORE, JSON.stringify({
    history: state.history,
    historyAt: Date.now(),
    role: state.systemPrompt || '',
    model: state.model || '',
    useProxy: !!state.useProxy,
    apiKey: state.apiKey || '',
    proxySecret: state.proxySecret || ''
  }));
  lsSet(LS_KEYS.MEMORY, JSON.stringify({
    enabled: !!state.mem.enabled,
    summary: state.mem.summary || ''
  }));
  lsSet(LS_KEYS.BRIEF_TPL, JSON.stringify(state.briefTemplate || []));
  lsSet(LS_KEYS.BRIEF_PARAMS, JSON.stringify(state.briefParams || {}));
  lsSet(LS_KEYS.THEME, state.theme || 'dark');

  state.lastSavedAt = Date.now();
  emit('core:saved', { at: state.lastSavedAt });
}

/** Snapshot simple (copie profonde) de l'état. */
export function snapshot() {
  if (typeof structuredClone === 'function') return structuredClone(state);
  return JSON.parse(JSON.stringify(state));
}

/* =======================
   API réseau (OpenAI ou proxy)
   ======================= */
function withTimeout(promiseFactory, ms = REQ_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const run = promiseFactory(ctrl.signal)
    .finally(() => clearTimeout(timer));
  return { run, abort: () => ctrl.abort() };
}

function buildHeaders(useProxy, apiKey, proxySecret) {
  const headers = { 'Content-Type': 'application/json' };
  if (useProxy) {
    if (proxySecret) headers['Authorization'] = `Bearer ${proxySecret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

/** Appel streaming → retourne un ReadableStreamDefaultReader */
export async function fetchStream(messages, opts = {}) {
  const model = opts.model ?? state.model ?? 'gpt-4o-mini';
  const useProxy = opts.useProxy ?? state.useProxy;
  // IMPORTANT: ne pas mélanger ?? et || sans parenthèses
  const apiKey = (((opts.apiKey ?? state.apiKey)) || '').trim();
  const proxySecret = (((opts.proxySecret ?? state.proxySecret)) || '').trim();

  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = buildHeaders(useProxy, apiKey, proxySecret);
  const body = useProxy
    ? JSON.stringify({ messages, model, stream: true })
    : JSON.stringify({ model, messages, temperature: 0.7, stream: true });

  const { run } = withTimeout(async (signal) => {
    const res = await fetch(url, { method: 'POST', headers, body, signal });
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy/clé invalide.');
      const txt = await res.text().catch(() => String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0, 180)}`);
    }
    if (!res.body) throw new Error('Pas de flux de réponse');
    return res.body.getReader();
  });
  return run;
}

/** Appel non-stream → retourne l’objet JSON OpenAI */
export async function fetchJSON(messages, opts = {}) {
  const model = opts.model ?? state.model ?? 'gpt-4o-mini';
  const useProxy = opts.useProxy ?? state.useProxy;
  // IMPORTANT: ne pas mélanger ?? et || sans parenthèses
  const apiKey = (((opts.apiKey ?? state.apiKey)) || '').trim();
  const proxySecret = (((opts.proxySecret ?? state.proxySecret)) || '').trim();

  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = buildHeaders(useProxy, apiKey, proxySecret);
  const body = useProxy
    ? JSON.stringify({ messages, model, stream: false, temperature: 0 })
    : JSON.stringify({ model, messages, stream: false, temperature: 0 });

  const { run } = withTimeout(async (signal) => {
    const res = await fetch(url, { method: 'POST', headers, body, signal });
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy/clé invalide.');
      const txt = await res.text().catch(() => String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0, 180)}`);
    }
    return res.json();
  });
  return run;
}

/** Lecteur SSE : appelle onDelta(text) pour chaque delta reçu. */
export async function readSSE(reader, onDelta) {
  const dec = new TextDecoder('utf-8');
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const l of lines) {
      const t = l.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content ?? '';
        if (d) onDelta(d);
      } catch {/* ignore parse */}
    }
  }
}

/* =======================
   Tokens & construction des messages
   ======================= */
export function estimateMessagesTokens(messages) {
  let total = 0;
  for (const m of messages) total += MSG_OVERHEAD + estTokensText(m.content) + 1;
  return total;
}

/** Construit les messages à envoyer à l’API en incluant rôle système, mémoire, historique récent. */
export function buildMessagesForAPI(userText = '') {
  const msgs = [];
  const sys = (state.systemPrompt || '').trim();
  if (sys) msgs.push({ role: 'system', content: sys });
  if (state.mem.enabled && state.mem.summary) {
    msgs.push({ role: 'system', content: `Mémoire conversationnelle :\n${state.mem.summary}` });
  }
  const recent = state.history.length > HISTORY_RECENT_KEEP
    ? state.history.slice(-HISTORY_RECENT_KEEP)
    : state.history;
  msgs.push(...recent);
  if (userText) msgs.push({ role: 'user', content: userText });
  return msgs;
}

/** Pour l’UI : calcule les tokens du message courant et de la requête complète. */
export function estimateTokensForInput(inputText = '') {
  const msgTokens = estTokensText(inputText);
  const reqMsgs = buildMessagesForAPI(inputText);
  const reqTokens = estimateMessagesTokens(reqMsgs);
  return {
    messageTokens: msgTokens,
    requestTokens: reqTokens,
    nearLimit: reqTokens > SOFT_BUDGET_TOK
  };
}

/* =======================
   Mémoire locale (résumé auto)
   ======================= */
const SUMMARY_SYS_PROMPT =
  `Tu es un assistant qui condense de longues conversations en français.
Objectif: conserver faits, décisions, préférences, contexte de tâche, termes/domaines, contraintes.
Fais un résumé structuré (puces brèves), ≤ ${SUMMARY_MAX_CHARS} caractères.`;

export async function maybeSummarizeIfNeeded(userText = '') {
  if (!state.mem.enabled) return false;

  const msgs = buildMessagesForAPI(userText);
  const tokens = estimateMessagesTokens(msgs);
  if (tokens < SOFT_BUDGET_TOK) return false;

  const cutoff = Math.max(0, state.history.length - HISTORY_RECENT_KEEP);
  const toSummarize = state.history.slice(0, cutoff);
  if (toSummarize.length < 6) return false;

  const convText = toSummarize.map(m => `${m.role}: ${m.content}`).join('\n');
  const sumMessages = [
    { role: 'system', content: SUMMARY_SYS_PROMPT },
    { role: 'user', content: `Conversation à condenser:\n${convText}` }
  ];

  try {
    const json = await fetchJSON(sumMessages, {
      model: state.model || 'gpt-4o-mini',
      useProxy: state.useProxy,
      apiKey: state.apiKey,
      proxySecret: state.proxySecret
    });
    const content = json?.choices?.[0]?.message?.content?.trim() || '';
    if (content) {
      state.mem.summary = content.slice(0, SUMMARY_MAX_CHARS);
      state.history = state.history.slice(-HISTORY_RECENT_KEEP);
      save();
      emit('core:memorySummaryChanged', { summary: state.mem.summary });
      return true;
    }
  } catch (e) {
    console.warn('Résumé mémoire échoué:', e?.message || e);
  }
  return false;
}

/* =======================
   Mutateurs (store)
   ======================= */
export function addHistory(role, content) {
  state.history.push({ role, content });
  emit('core:historyAdded', { role, content, length: state.history.length });
}
export function clearHistory() {
  state.history = [];
  state.mem.summary = '';
  emit('core:historyCleared');
  save();
}

export function setSystemPrompt(text) {
  state.systemPrompt = text || '';
  emit('ui:roleChanged', { systemPrompt: state.systemPrompt });
  save();
}
export function setModel(m) {
  state.model = m || 'gpt-4o-mini';
  emit('core:modelChanged', { model: state.model });
  save();
}
export function setUseProxy(v) {
  state.useProxy = !!v;
  emit('core:proxyChanged', { useProxy: state.useProxy });
  save();
}
export function setApiKey(k) {
  state.apiKey = k || '';
  emit('core:apiKeyChanged', { hasKey: !!state.apiKey });
  save();
}
export function setProxySecret(s) {
  state.proxySecret = s || '';
  emit('core:proxySecretChanged', { hasSecret: !!state.proxySecret });
  save();
}
export function setMemoryEnabled(v) {
  state.mem.enabled = !!v;
  emit('core:memoryToggled', { enabled: state.mem.enabled });
  save();
}
export function purgeMemorySummary() {
  state.mem.summary = '';
  emit('core:memorySummaryChanged', { summary: '' });
  save();
}
export function setTheme(t) {
  state.theme = (t === 'light' || t === 'dark') ? t : state.theme;
  emit('core:themeChanged', { theme: state.theme });
  save();
}

// Brief (stockage pur)
export function setBriefTemplate(arr) {
  state.briefTemplate = Array.isArray(arr) ? arr : [];
  emit('brief:templateChanged', { template: state.briefTemplate });
  save();
}
export function setBriefParams(params = {}) {
  state.briefParams = {
    userName: params.userName ?? state.briefParams.userName,
    notes: params.notes ?? state.briefParams.notes,
    targets: {
      sales: Number(params?.targets?.sales ?? state.briefParams.targets.sales),
      visits: Number(params?.targets?.visits ?? state.briefParams.targets.visits),
    },
    examples: params.examples ?? state.briefParams.examples
  };
  emit('brief:paramsChanged', { params: snapshot().briefParams });
  save();
}

/* =======================
   Init
   ======================= */
export function init() {
  loadFromStorage();
  emit('core:loaded', snapshot());
  return snapshot();
}
