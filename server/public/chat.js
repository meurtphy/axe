// chat.js — logique réseau + flux assistant — ES module
import { state, on, emit, save } from './core.js';

/* =======================
   Constantes & helpers
   ======================= */
const MSG_OVERHEAD = 3;
const SOFT_BUDGET_TOK = 6000;
const HISTORY_RECENT_KEEP = 12;
const SUMMARY_MAX_CHARS = 1400;
const REQ_TIMEOUT_MS = 60000;

const estTokensText = (t) => Math.ceil((t || '').trim().length / 4);
function estimateMessagesTokens(messages) {
  let total = 0;
  for (const m of messages) total += MSG_OVERHEAD + estTokensText(m.content) + 1;
  return total;
}

/* =======================
   Construction messages
   ======================= */
function buildMessagesForAPI(userText) {
  const msgs = [];
  const sys = (state.systemPrompt || '').trim();
  if (sys) msgs.push({ role: 'system', content: sys });

  if (state.mem.enabled && state.mem.summary) {
    msgs.push({ role: 'system', content: `Mémoire conversationnelle :\n${state.mem.summary}` });
  }

  const hist = state.history || [];
  const recent = hist.length > HISTORY_RECENT_KEEP ? hist.slice(-HISTORY_RECENT_KEEP) : hist;
  msgs.push(...recent);
  if (userText) msgs.push({ role: 'user', content: userText });
  return msgs;
}

/* =======================
   Réseau
   ======================= */
function withTimeout(promiseFactory, ms = REQ_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return {
    signal: ctrl.signal,
    run: promiseFactory(ctrl.signal).finally(() => clearTimeout(timer)),
    abort: () => ctrl.abort()
  };
}

async function fetchStream(messages, { model, apiKey, useProxy, proxySecret }) {
  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = { 'Content-Type': 'application/json' };
  if (useProxy) {
    if (proxySecret) headers['Authorization'] = `Bearer ${proxySecret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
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
  return await run;
}

async function fetchJSON(messages, { model, apiKey, useProxy, proxySecret, temperature = 0 }) {
  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = { 'Content-Type': 'application/json' };
  if (useProxy) {
    if (proxySecret) headers['Authorization'] = `Bearer ${proxySecret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  const body = useProxy
    ? JSON.stringify({ messages, model, stream: false, temperature })
    : JSON.stringify({ model, messages, stream: false, temperature });

  const { run } = withTimeout(async (signal) => {
    const res = await fetch(url, { method: 'POST', headers, body, signal });
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy/clé invalide.');
      const txt = await res.text().catch(() => String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0, 180)}`);
    }
    return res.json();
  });
  return await run;
}

/* =======================
   SSE reader
   ======================= */
async function readSSE(reader, onDelta) {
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
      } catch { /* ignore bad chunk */ }
    }
  }
}

/* =======================
   Mémoire locale – résumé auto
   ======================= */
async function maybeSummarizeIfNeeded(userText) {
  if (!state.mem.enabled) return false;

  const msgs = buildMessagesForAPI(userText);
  const tokens = estimateMessagesTokens(msgs);
  if (tokens < SOFT_BUDGET_TOK) return false;

  const cutoff = Math.max(0, (state.history || []).length - HISTORY_RECENT_KEEP);
  const toSummarize = (state.history || []).slice(0, cutoff);
  if (toSummarize.length < 6) return false;

  const convText = toSummarize.map(m => `${m.role}: ${m.content}`).join('\n');
  const sumMessages = [
    { role: 'system', content:
`Tu es un assistant qui condense de longues conversations en français.
Objectif: conserver faits, décisions, préférences, contexte de tâche, termes/domaines, contraintes.
Fais un résumé structuré (puces brèves), ≤ ${SUMMARY_MAX_CHARS} caractères.` },
    { role: 'user', content: `Conversation à condenser:\n${convText}` }
  ];

  try {
    const json = await fetchJSON(sumMessages, {
      model: state.model || 'gpt-4o-mini',
      apiKey: state.apiKey || '',
      useProxy: !!state.useProxy,
      proxySecret: state.proxySecret || '',
      temperature: 0
    });
    const content = json?.choices?.[0]?.message?.content?.trim() || '';
    if (content) {
      state.mem.summary = content.slice(0, SUMMARY_MAX_CHARS);
      // tronque l'historique aux plus récents
      state.history = (state.history || []).slice(-HISTORY_RECENT_KEEP);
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
   Envoi chat (stream)
   ======================= */
async function handleSend(text) {
  // 1) Append côté store
  state.history = state.history || [];
  state.history.push({ role: 'user', content: text });
  save();

  // 2) Mémoire si besoin
  await maybeSummarizeIfNeeded(text);

  // 3) Préparation & flux
  const msgs = buildMessagesForAPI(text);

  emit('chat:assistantStart');
  let acc = '';

  try {
    const reader = await fetchStream(msgs, {
      model: state.model || 'gpt-4o-mini',
      apiKey: state.apiKey || '',
      useProxy: !!state.useProxy,
      proxySecret: state.proxySecret || ''
    });

    await readSSE(reader, (d) => {
      acc += d;
      emit('chat:assistantDelta', { delta: d });
    });

    // 4) Fin — on persiste
    state.history.push({ role: 'assistant', content: acc });
    save();
    emit('chat:assistantDone', { text: acc });
  } catch (err) {
    emit('chat:error', { message: err?.message || String(err) });
  }
}

/* =======================
   API auxiliaire pour brief.js
   ======================= */
export async function askJSON(messages, { temperature = 0 } = {}) {
  const json = await fetchJSON(messages, {
    model: state.model || 'gpt-4o-mini',
    apiKey: state.apiKey || '',
    useProxy: !!state.useProxy,
    proxySecret: state.proxySecret || '',
    temperature
  });
  const content = json?.choices?.[0]?.message?.content ?? '';
  return String(content);
}

/* =======================
   Abonnements & init
   ======================= */
function subscribe() {
  on('ui:sendRequested', ({ text }) => handleSend(text));
  on('ui:clearRequested', () => {
    state.history = [];
    state.mem.summary = '';
    save();
    emit('chat:cleared');
  });
}

export function init() {
  subscribe();
  return true;
}
