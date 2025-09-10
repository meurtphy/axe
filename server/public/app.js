/* =======================
   Helpers & Constantes
   ======================= */
const $ = (s, r=document) => r.querySelector(s);
const fmtTime = (d=new Date()) => d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});

// Estimation naïve mais efficace pour FR/EN: ~4 caractères = 1 token
const estTokensText = (t) => Math.ceil((t || '').trim().length / 4);

// Overhead simple par message (rôle+encapsulation)
const MSG_OVERHEAD = 3;

// Budget souple pour déclencher un résumé (tu peux ajuster)
const SOFT_BUDGET_TOK = 6000;
const HISTORY_RECENT_KEEP = 12;
const SUMMARY_MAX_CHARS = 1400;
const REQ_TIMEOUT_MS = 60000;

const prefersReduced = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* =======================
   Références DOM
   ======================= */
const thread   = $('#thread');
const tplUser  = $('#tpl-user');
const tplAsst  = $('#tpl-assistant');
const input    = $('#input');
const sendBtn  = $('#sendBtn');
const typing   = $('#typing');

const roleBtn  = $('#roleBtn');
const rolePanel= $('#rolePanel');
const overlay  = $('#overlay');
const closeRole= $('#closeRole');
const clearRole= $('#clearRole');

const systemPromptEl = $('#systemPrompt');
const rememberRole   = $('#rememberRole');

const apiKeyEl   = $('#apiKey');
const modelEl    = $('#model');
const useProxyEl = $('#useProxy');

const clearBtn = $('#clearBtn');
const exportBtn= $('#exportBtn');

const proxySecretEl = $('#proxySecret');

const statusEl = $('#status');
const jumpBtn  = $('#jumpBtn');
const themeBtn = $('#themeBtn');
const controlsEl = $('.controls');

/* --- Focus cards --- */
const focusShade = $('#focusShade');
const sectionBtns = document.querySelectorAll('.section-btn');
const focusCards = document.querySelectorAll('.focuscard');
const presetsBody = $('#dlg-presets .focuscard-body'); // conteneur de la fiche Presets

/* =======================
   État
   ======================= */
let history = [];                      // [{role, content}]
let lastMsgMeta = { role: null, t: 0 } // horodatage/groupe
let memEnabled = true;                 // mémoire locale
let memSummary = "";                   // résumé local
let sending = false;

/* Focus card state */
let openDialog = null;
let lastTrigger = null;
let releaseFocusTrap = null;

/* Presets cache */
let PRESETS_CACHE = null;

/* =======================
   Persistance
   ======================= */
const STORAGE = {
  load(){
    try{
      const s = JSON.parse(localStorage.getItem('imchat_v2') || '{}');
      history = s.history || [];
      if (s.role){ systemPromptEl.value = s.role; rememberRole.checked = true; }
      if (s.model) modelEl.value = s.model;
      if (typeof s.useProxy === 'boolean') useProxyEl.checked = s.useProxy;
      if (s.apiKey) apiKeyEl.value = s.apiKey;
      if (s.proxySecret && proxySecretEl) proxySecretEl.value = s.proxySecret;

      const mem = JSON.parse(localStorage.getItem('imchat_memory') || '{}');
      memEnabled = typeof mem.enabled === 'boolean' ? mem.enabled : true;
      memSummary = mem.summary || "";

      const t = localStorage.getItem('imchat_theme')
        || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
      document.body.dataset.theme = t;
    }catch{}
  },
  save(){
    localStorage.setItem('imchat_v2', JSON.stringify({
      history,
      role: rememberRole.checked ? systemPromptEl.value : '',
      model: modelEl.value,
      useProxy: useProxyEl.checked,
      apiKey: apiKeyEl.value,
      proxySecret: proxySecretEl?.value || ''
    }));
    localStorage.setItem('imchat_memory', JSON.stringify({
      enabled: memEnabled,
      summary: memSummary
    }));
  }
};

/* =======================
   Injection UI (mémoire + tokens)
   ======================= */
function injectUIOnce(){
  // ~tokens sous la zone d'entrée
  if (!$('#tok')) {
    const tok = document.createElement('div');
    tok.id = 'tok';
    tok.className = 'muted';
    tok.style.fontSize = '12px';
    tok.style.margin = '0 4px';
    const composer = $('.composer');
    composer?.appendChild(tok);
  }
  // Toggle mémoire dans la fiche API
  if (!$('#memToggle')) {
    const apiCfg = $('.api-config');
    if (apiCfg) {
      const wrap = document.createElement('label');
      wrap.className = 'switch';
      wrap.innerHTML = `
        <input id="memToggle" type="checkbox" ${memEnabled ? 'checked':''} />
        <span>Mémoire locale (résumé auto)</span>
        <button id="purgeMem" class="ghost small" style="margin-left:auto;">Purger</button>
      `;
      apiCfg.appendChild(wrap);
      $('#memToggle')?.addEventListener('change', (e)=>{ memEnabled = !!e.target.checked; STORAGE.save(); renderTokenLine(); updateStatus(); });
      $('#purgeMem')?.addEventListener('click', ()=>{ memSummary = ""; STORAGE.save(); renderTokenLine(); updateStatus(); });
    }
  }
}

/* =======================
   UI helpers
   ======================= */
function atBottom(){
  return Math.abs(thread.scrollHeight - thread.scrollTop - thread.clientHeight) < 40;
}
function updateStatus(){
  if (!statusEl) return;
  const role = systemPromptEl.value.trim();
  const model = modelEl.value;
  const mem = memEnabled ? (memSummary ? '· Mémoire: ON✓' : '· Mémoire: ON') : '· Mémoire: OFF';
  statusEl.textContent = (role ? `Rôle: ${role.slice(0,40)}` : "Rôle: défaut") + ` · ${model} ${mem}`;
  statusEl.title = role || "Rôle: défaut";
}
function ensureDaySeparator(now = new Date()){
  const last = thread.querySelector('.day-sep:last-of-type');
  const lastText = last?.dataset?.d || "";
  const label = now.toLocaleDateString([], { weekday:'short', day:'2-digit', month:'short' });
  if (label !== lastText){
    const div = document.createElement('div');
    div.className = 'day-sep';
    div.dataset.d = label;
    div.innerHTML = `<span>${label}</span>`;
    thread.appendChild(div);
  }
}
function appendMsg(role, text){
  ensureDaySeparator(new Date());
  const tpl = role === 'user' ? tplUser : tplAsst;
  const node = tpl.content.firstElementChild.cloneNode(true);

  node.querySelector('.bubble').textContent = text;

  const now = Date.now();
  const sameRole = lastMsgMeta.role === role;
  const compact = sameRole && (now - lastMsgMeta.t <= 120000);
  if (compact) node.classList.add('compact');
  if (role === 'assistant' && compact) node.classList.add('continued');

  node.querySelector('time').textContent = compact ? "" : fmtTime();
  lastMsgMeta = { role, t: now };

  const stick = atBottom();
  thread.appendChild(node);
  if (stick) thread.scrollTop = thread.scrollHeight;
  return node;
}
function showTyping(v){ typing?.classList.toggle('hidden', !v); }
function autoresize(){ input.style.height='auto'; input.style.height=Math.min(input.scrollHeight,180)+'px'; }
function openRole(){ rolePanel?.classList.add('open'); overlay?.classList.add('show'); rolePanel?.setAttribute('aria-hidden','false'); }
function closeRolePanel(){ rolePanel?.classList.remove('open'); overlay?.classList.remove('show'); rolePanel?.setAttribute('aria-hidden','true'); }
function disableUI(b){ if (input) input.disabled=b; if (sendBtn) sendBtn.disabled=b; }

/* =======================
   iOS clavier: padding bas dynamique
   ======================= */
(function initKeyboardPadding(){
  if (!controlsEl || !window.visualViewport) return;
  const update = () => {
    const kb = Math.max(0, window.innerHeight - window.visualViewport.height);
    controlsEl.style.paddingBottom = `calc(14px + env(safe-area-inset-bottom) + ${kb}px)`;
  };
  window.visualViewport.addEventListener('resize', update);
  window.visualViewport.addEventListener('scroll', update);
  update();
})();

/* =======================
   Tokens: estimation & affichage
   ======================= */
function estimateMessagesTokens(messages){
  let total = 0;
  for (const m of messages){
    total += MSG_OVERHEAD + estTokensText(m.content) + 1; // +1 rôle
  }
  return total;
}
function buildMessagesForAPI(userText){
  const msgs = [];
  const sys = systemPromptEl?.value?.trim();
  if (sys) msgs.push({ role:'system', content: sys });

  if (memEnabled && memSummary){
    msgs.push({
      role:'system',
      content: `Mémoire conversationnelle (résumé concis à intégrer au contexte) :\n${memSummary}`
    });
  }
  const recent = history.length > HISTORY_RECENT_KEEP ? history.slice(-HISTORY_RECENT_KEEP) : history;
  msgs.push(...recent);
  if (userText) msgs.push({ role:'user', content: userText });
  return msgs;
}
function renderTokenLine(){
  const tokEl = $('#tok'); if (!tokEl) return;
  const current = estTokensText(input?.value || '');
  const reqMsgs = buildMessagesForAPI(input?.value || '');
  const req = estimateMessagesTokens(reqMsgs);
  const warn = req > SOFT_BUDGET_TOK ? ' ⚠︎ proche de la limite' : '';
  tokEl.textContent = `≈ ${current} tokens (message) · ≈ ${req} tokens (requête)${warn}`;
}

/* =======================
   Réseau
   ======================= */
function withTimeout(promiseFactory, ms){
  const ctrl = new AbortController();
  const timer = setTimeout(()=>ctrl.abort(), ms);
  return {
    signal: ctrl.signal,
    run: promiseFactory(ctrl.signal).finally(()=>clearTimeout(timer)),
    abort: ()=>ctrl.abort()
  };
}

async function fetchStream(messages, {model, apiKey, useProxy}){
  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = { 'Content-Type':'application/json' };
  if (useProxy) {
    const secret = proxySecretEl?.value?.trim();
    if (secret) headers['Authorization'] = `Bearer ${secret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  const body = useProxy
    ? JSON.stringify({ messages, model, stream:true })
    : JSON.stringify({ model, messages, temperature:0.7, stream:true });

  const { run } = withTimeout(async (signal)=>{
    const res = await fetch(url, { method:'POST', headers, body, signal });
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy/clé invalide.');
      const txt = await res.text().catch(()=>String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0,180)}`);
    }
    if (!res.body) throw new Error('Pas de flux de réponse');
    return res.body.getReader();
  }, REQ_TIMEOUT_MS);

  return await run;
}

async function fetchJSON(messages, {model, apiKey, useProxy}){
  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = { 'Content-Type':'application/json' };
  if (useProxy) {
    const secret = proxySecretEl?.value?.trim();
    if (secret) headers['Authorization'] = `Bearer ${secret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  const body = useProxy
    ? JSON.stringify({ messages, model, stream:false, temperature:0 })
    : JSON.stringify({ model, messages, stream:false, temperature:0 });

  const { run } = withTimeout(async (signal)=>{
    const res = await fetch(url, { method:'POST', headers, body, signal });
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy/clé invalide.');
      const txt = await res.text().catch(()=>String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0,180)}`);
    }
    return res.json();
  }, REQ_TIMEOUT_MS);

  return await run;
}

/* =======================
   Mémoire locale : résumé auto
   ======================= */
async function maybeSummarizeIfNeeded(userText){
  if (!memEnabled) return false;

  const msgs = buildMessagesForAPI(userText);
  const tokens = estimateMessagesTokens(msgs);
  if (tokens < SOFT_BUDGET_TOK) return false;

  const cutoff = Math.max(0, history.length - HISTORY_RECENT_KEEP);
  const toSummarize = history.slice(0, cutoff);
  if (toSummarize.length < 6) return false;

  const convText = toSummarize.map(m => `${m.role}: ${m.content}`).join('\n');
  const sumMessages = [
    { role: 'system', content:
`Tu es un assistant qui condense de longues conversations en français.
Objectif: conserver faits, décisions, préférences, contexte de tâche, termes/domaines, contraintes.
Fais un résumé structuré (puces brèves), ≤ ${SUMMARY_MAX_CHARS} caractères.
Ne reproduis pas mot à mot; évite le superflu; pas de conseils; pas de markup lourd.` },
    { role: 'user', content: `Conversation à condenser (format "role: content"):\n${convText}` }
  ];

  try{
    const json = await fetchJSON(sumMessages, {
      model: modelEl.value || 'gpt-4o-mini',
      apiKey: apiKeyEl?.value?.trim(),
      useProxy: !!useProxyEl?.checked
    });
    const content = json?.choices?.[0]?.message?.content?.trim() || "";
    if (content) {
      memSummary = content.slice(0, SUMMARY_MAX_CHARS);
      history = history.slice(-HISTORY_RECENT_KEEP);
      STORAGE.save();
      updateStatus();
      renderTokenLine();
      return true;
    }
  }catch(e){
    console.warn('Résumé mémoire échoué:', e?.message || e);
  }
  return false;
}

/* =======================
   SSE reader
   ======================= */
async function readSSE(reader, onDelta){
  const dec = new TextDecoder('utf-8');
  let buf = '';
  while(true){
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, {stream:true});
    const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const l of lines){
      const t = l.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') return;
      try{
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content ?? '';
        if (d) onDelta(d);
      }catch{}
    }
  }
}

/* =======================
   Focus cards (fiche centrale)
   ======================= */
function getFocusable(container){
  return Array.from(container.querySelectorAll(
    'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])'
  ));
}

function trapFocus(container){
  const focusables = getFocusable(container);
  if (!focusables.length) return () => {};
  const first = focusables[0], last = focusables[focusables.length - 1];

  function onKey(e){
    if (e.key !== 'Tab') return;
    if (focusables.length === 1){ e.preventDefault(); return; }
    if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
  }
  container.addEventListener('keydown', onKey);
  return () => container.removeEventListener('keydown', onKey);
}

function openFocus(id, trigger){
  const card = document.getElementById(id);
  if (!card) return;

  // close another first
  if (openDialog && openDialog !== card) closeFocus();

  lastTrigger = trigger || null;
  document.querySelector('.app')?.setAttribute('aria-hidden','true');
  rolePanel?.setAttribute('aria-hidden','true');

  // prepare
  card.hidden = false;
  focusShade?.classList.remove('hidden');
  focusShade?.setAttribute('aria-hidden','false');

  // FLIP
  if (!prefersReduced()){
    const fromRect = (trigger?.getBoundingClientRect && trigger.getBoundingClientRect()) || {left: window.innerWidth/2, top: 0, width: 1, height: 1};
    const toRect = card.getBoundingClientRect();
    const dx = fromRect.left - toRect.left + (fromRect.width - toRect.width)/2;
    const dy = fromRect.top  - toRect.top  + (fromRect.height - toRect.height)/2;
    const sx = Math.max(0.3, fromRect.width  / Math.max(1,toRect.width));
    const sy = Math.max(0.3, fromRect.height / Math.max(1,toRect.height));

    card.style.transformOrigin = 'top left';
    card.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    card.style.opacity = '0.001';
    card.getBoundingClientRect();
    card.style.transition = 'transform 200ms cubic-bezier(.2,.7,.2,1), opacity 140ms ease-out';
    requestAnimationFrame(()=>{
      card.style.transform = 'translate(0,0) scale(1,1)';
      card.style.opacity = '1';
    });
  }

  // focus trap
  releaseFocusTrap = trapFocus(card);
  const first = getFocusable(card)[0];
  first?.focus({preventScroll:true});

  openDialog = card;

  // Injections conditionnelles
  if (id === 'dlg-api') injectUIOnce();
  if (id === 'dlg-presets') loadPresetsOnce(); // charge et rend la liste de presets
}

function closeFocus(){
  if (!openDialog) return;

  if (!prefersReduced() && lastTrigger){
    const toRect = (lastTrigger.getBoundingClientRect && lastTrigger.getBoundingClientRect()) || {left: window.innerWidth/2, top: 0, width: 1, height: 1};
    const fromRect = openDialog.getBoundingClientRect();
    const dx = toRect.left - fromRect.left + (toRect.width - fromRect.width)/2;
    const dy = toRect.top  - fromRect.top  + (toRect.height - fromRect.height)/2;
    const sx = Math.max(0.3, toRect.width  / Math.max(1,fromRect.width));
    const sy = Math.max(0.3, toRect.height / Math.max(1,fromRect.height));

    openDialog.style.transformOrigin = 'top left';
    openDialog.style.transition = 'transform 200ms cubic-bezier(.2,.7,.2,1), opacity 120ms ease-in';
    requestAnimationFrame(()=>{
      openDialog.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      openDialog.style.opacity = '0';
    });
    setTimeout(() => finalizeClose(), 200);
  } else {
    finalizeClose();
  }

  function finalizeClose(){
    openDialog.hidden = true;
    openDialog.style.transition = openDialog.style.transform = openDialog.style.opacity = '';
    focusShade?.classList.add('hidden');
    focusShade?.setAttribute('aria-hidden','true');

    document.querySelector('.app')?.setAttribute('aria-hidden','false');
    rolePanel?.setAttribute('aria-hidden','false');

    releaseFocusTrap?.(); releaseFocusTrap = null;
    lastTrigger?.focus?.({preventScroll:true});
    openDialog = null;
  }
}

/* =======================
   Presets (chargement & rendu)
   ======================= */
async function loadPresetsOnce(){
  try{
    if (PRESETS_CACHE) { renderPresets(PRESETS_CACHE); return; }
    // Pas de cache pour éviter les soucis en dev
    const res = await fetch('presets.json', { cache:'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.presets)) throw new Error('Format presets invalide');
    PRESETS_CACHE = data.presets;
    renderPresets(PRESETS_CACHE);
  }catch(e){
    if (presetsBody){
      presetsBody.innerHTML = `
        <div class="muted">Impossible de charger <code>presets.json</code> (${e.message}).</div>
        <div><button class="ghost" id="retryPresets">Réessayer</button></div>
      `;
      $('#retryPresets')?.addEventListener('click', loadPresetsOnce);
    }
  }
}

function renderPresets(list){
  if (!presetsBody) return;

  // UI minimaliste : barre de recherche + liste
  presetsBody.innerHTML = `
    <div style="display:flex; gap:8px; align-items:center;">
      <input id="presetSearch" placeholder="Rechercher un rôle (nom, tag)..." style="flex:1; padding:8px 10px; border:1px solid #2a2a33; border-radius:10px; background:#0f0f14; color:var(--text);" />
      <button id="clearSearch" class="ghost small">Effacer</button>
    </div>
    <div id="presetList" style="display:grid; gap:10px; margin-top:10px;"></div>
  `;

  const searchEl = $('#presetSearch');
  const clearBtn = $('#clearSearch');
  const listEl   = $('#presetList');

  const renderList = (items) => {
    if (!items.length){
      listEl.innerHTML = `<div class="muted">Aucun preset.</div>`;
      return;
    }
    listEl.innerHTML = items.map(p => `
      <div class="section-btn" data-id="${p.id}" style="display:flex; justify-content:space-between; align-items:center;">
        <div style="display:flex; gap:10px; align-items:center;">
          <div style="font-size:18px;">${p.emoji || '🧩'}</div>
          <div style="display:flex; flex-direction:column;">
            <span class="section-title">${escapeHtml(p.name || p.id)}</span>
            <span class="section-hint">${escapeHtml(p.description || '')}</span>
            ${p.tags?.length ? `<span class="section-hint">#${p.tags.slice(0,6).join(' #')}</span>` : ''}
          </div>
        </div>
        <div style="display:flex; gap:6px;">
          <button class="ghost small use-preset" data-id="${p.id}">Utiliser</button>
          <button class="ghost small copy-preset" data-id="${p.id}">Copier</button>
        </div>
      </div>
    `).join('');
    // Events
    listEl.querySelectorAll('.use-preset').forEach(btn=>{
      btn.addEventListener('click', (e)=>{
        const id = e.currentTarget.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset) applyPreset(preset);
      });
    });
    listEl.querySelectorAll('.copy-preset').forEach(btn=>{
      btn.addEventListener('click', async (e)=>{
        const id = e.currentTarget.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset?.system){
          try{ await navigator.clipboard.writeText(preset.system); e.currentTarget.textContent='Copié ✓'; setTimeout(()=>e.currentTarget.textContent='Copier', 1200); }
          catch{ alert('Copie impossible'); }
        }
      });
    });
    // Clic sur la carte = utiliser
    listEl.querySelectorAll('.section-btn').forEach(card=>{
      card.addEventListener('click', (e)=>{
        if (e.target.closest('button')) return; // éviter double
        const id = card.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset) applyPreset(preset);
      });
    });
  };

  const doFilter = () => {
    const q = (searchEl.value || '').toLowerCase().trim();
    if (!q) return renderList(list);
    const filtered = list.filter(p =>
      (p.name||'').toLowerCase().includes(q) ||
      (p.description||'').toLowerCase().includes(q) ||
      (p.tags||[]).some(t => (t||'').toLowerCase().includes(q))
    );
    renderList(filtered);
  };

  searchEl.addEventListener('input', doFilter);
  clearBtn.addEventListener('click', ()=>{ searchEl.value=''; doFilter(); });
  renderList(list);
}

function applyPreset(preset){
  if (!preset?.system) return;
  systemPromptEl.value = preset.system;
  rememberRole.checked = true;
  STORAGE.save();
  updateStatus();
  renderTokenLine();
  closeFocus();
}

function escapeHtml(s=''){
  return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
}

/* =======================
   Envoi
   ======================= */
async function send(){
  if (sending) return;
  const text = input?.value?.trim();
  if (!text) return;

  injectUIOnce();

  appendMsg('user', text);
  history.push({ role:'user', content:text });
  input.value=''; autoresize(); showTyping(true); disableUI(true); sending = true;

  await maybeSummarizeIfNeeded(text);

  const msgs = buildMessagesForAPI();
  msgs.push({ role:'user', content:text });

  const holder = { text:'' };
  const asst = appendMsg('assistant', '');
  const lastBubble = asst.querySelector('.bubble');

  try{
    const reader = await fetchStream(msgs, {
      model: modelEl.value || 'gpt-4o-mini',
      apiKey: apiKeyEl?.value?.trim(),
      useProxy: !!useProxyEl?.checked
    });

    await readSSE(reader, (d)=>{
      holder.text += d;
      lastBubble.textContent = holder.text;
      if (atBottom()) thread.scrollTop = thread.scrollHeight;
    });
  }catch(err){
    lastBubble.textContent = `⚠️ ${err?.message || err}`;
  }finally{
    showTyping(false);
    history.push({ role:'assistant', content: holder.text });
    STORAGE.save();
    disableUI(false); sending = false;
    renderTokenLine();
  }
}

/* =======================
   Événements
   ======================= */
input?.addEventListener('input', ()=>{ autoresize(); if (sendBtn) sendBtn.disabled = !input.value.trim(); renderTokenLine(); });
input?.addEventListener('keydown', (e)=>{ if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); } });
sendBtn?.addEventListener('click', send);

// Panneau Rôle (latéral)
roleBtn?.addEventListener('click', openRole);
closeRole?.addEventListener('click', closeRolePanel);
overlay?.addEventListener('click', closeRolePanel);
document.addEventListener('keydown', (e)=>{
  if (e.key === 'Escape' && openDialog){ e.preventDefault(); closeFocus(); return; }
  if (e.key === 'Escape' && rolePanel?.classList.contains('open')) closeRolePanel();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openRole(); }
});
clearRole?.addEventListener('click', ()=>{ systemPromptEl.value=''; STORAGE.save(); updateStatus(); renderTokenLine(); });

// Anciennes “chips” (si encore présentes dans le DOM)
document.querySelectorAll('.chip').forEach(chip=>{
  chip.addEventListener('click', ()=>{
    systemPromptEl.value = chip.dataset.text || '';
    rememberRole.checked = true;
    STORAGE.save(); updateStatus(); renderTokenLine();
  });
});

// Clear / Export
clearBtn?.addEventListener('click', ()=>{
  if (confirm('Effacer la conversation ?')){
    history = []; memSummary = ""; lastMsgMeta = {role:null,t:0};
    thread.innerHTML=''; STORAGE.save(); renderTokenLine(); updateStatus();
  }
});
exportBtn?.addEventListener('click', ()=>{
  const data = {
    exportedAt: new Date().toISOString(),
    system: systemPromptEl.value.trim(),
    model: modelEl.value,
    memory: { enabled: memEnabled, summary: memSummary },
    history
  };
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href=url; a.download='chat-export.json'; a.click(); URL.revokeObjectURL(url);
});

// Jump-to-bottom
thread?.addEventListener('scroll', ()=>{ jumpBtn?.classList.toggle('hidden', atBottom()); });
jumpBtn?.addEventListener('click', ()=>{ thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' }); });

// Thème
themeBtn?.addEventListener('click', ()=>{
  const next = (document.body.dataset.theme === 'light') ? 'dark' : 'light';
  document.body.dataset.theme = next;
  localStorage.setItem('imchat_theme', next);
});

// Focus cards open/close
sectionBtns.forEach(btn=>{
  btn.addEventListener('click', ()=> openFocus(btn.dataset.open, btn));
});
focusShade?.addEventListener('click', closeFocus);
document.querySelectorAll('[data-close]').forEach(btn=>{
  btn.addEventListener('click', closeFocus);
});

// Mises à jour statut
systemPromptEl?.addEventListener('input', updateStatus);
modelEl?.addEventListener('change', updateStatus);

/* =======================
   Init
   ======================= */
STORAGE.load();
injectUIOnce();
autoresize();
if (sendBtn) sendBtn.disabled = !input?.value?.trim();
if (history.length){
  for (const m of history) appendMsg(m.role === 'user' ? 'user' : 'assistant', m.content);
}
updateStatus();
renderTokenLine();
