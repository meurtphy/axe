/* =======================
   Helpers & Constantes
   ======================= */
const $ = (s, r=document) => r.querySelector(s);
const fmtTime = (d=new Date()) => d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});

// ≈ estimation token (4 chars ≈ 1 token)
const estTokensText = (t) => Math.ceil((t || '').trim().length / 4);
const MSG_OVERHEAD = 3;

const SOFT_BUDGET_TOK = 6000;
const HISTORY_RECENT_KEEP = 12;
const SUMMARY_MAX_CHARS = 1400;
const REQ_TIMEOUT_MS = 60000;

const prefersReduced = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ===== Effets néon: beam + ripple (auto-CSS inline) ===== */
function ensureEphemeralStyles(){
  if (document.getElementById('ephemeral-styles')) return;
  const style = document.createElement('style');
  style.id = 'ephemeral-styles';
  style.textContent = `
    .neon-beam{
      position:fixed; left:0; top:0; height:2px; z-index:1000;
      background:linear-gradient(90deg, transparent, var(--neon), transparent);
      filter: drop-shadow(0 0 10px var(--neon-soft)) drop-shadow(0 0 24px var(--neon-dim));
      transform-origin:0% 50%; opacity:0; pointer-events:none;
    }
    .trigger-ripple{
      position:fixed; left:var(--x); top:var(--y); width:6px; height:6px;
      transform:translate(-50%,-50%) scale(0); border-radius:999px; z-index:1000;
      background:radial-gradient(circle at center, var(--neon) 0%, transparent 70%);
      opacity:.85; animation:ephem-ripple .6s ease-out forwards;
      pointer-events:none;
    }
    @keyframes ephem-ripple{
      to{ transform:translate(-50%,-50%) scale(24); opacity:0; }
    }
  `;
  document.head.appendChild(style);
}
function ensureBeam(){
  ensureEphemeralStyles();
  let el = document.querySelector('.neon-beam');
  if (!el){
    el = document.createElement('div');
    el.className = 'neon-beam';
    document.body.appendChild(el);
  }
  return el;
}
function showRippleAt(x, y){
  ensureEphemeralStyles();
  const r = document.createElement('div');
  r.className = 'trigger-ripple';
  r.style.setProperty('--x', `${x}px`);
  r.style.setProperty('--y', `${y}px`);
  document.body.appendChild(r);
  r.addEventListener('animationend', ()=> r.remove(), {once:true});
}
function centerOfRect(rc){ return { x: rc.left + rc.width/2, y: rc.top + rc.height/2 }; }
function animateBeam(fromRect, toPoint){
  const beam = ensureBeam();
  const a = centerOfRect(fromRect);
  const b = toPoint || { x: innerWidth/2, y: innerHeight/2 };
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);

  beam.style.transition = 'none';
  beam.style.opacity = '1';
  beam.style.width = `${Math.max(1,len)}px`;
  beam.style.transform = `translate(${a.x}px, ${a.y}px) rotate(${ang}rad) scaleX(0.0001)`;
  // kick
  beam.getBoundingClientRect();
  beam.style.transition = 'transform 360ms var(--popup-ease), opacity 260ms ease';
  beam.style.transform = `translate(${a.x}px, ${a.y}px) rotate(${ang}rad) scaleX(1)`;
  clearTimeout(animateBeam._t1); clearTimeout(animateBeam._t2);
  animateBeam._t1 = setTimeout(()=> beam.style.opacity = '0', 420);
  animateBeam._t2 = setTimeout(()=> {
    beam.removeAttribute('style');
  }, 760);
}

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

/* --- Brief du jour (fiche centrale) --- */
const dlgBrief        = $('#dlg-brief');
const briefClockEl    = $('#briefClock');
const briefModeEl     = $('#briefMode');
const briefThemeEl    = $('#briefTheme');
const briefStateEl    = $('#briefState');

const briefTodayList  = $('#briefTodayList');
const briefYesterEl   = $('#briefYesterday');

const briefTplEl      = $('#briefTemplateText');
const briefValidateBt = $('#briefApplyBtn');
const briefRefreshBt  = $('#briefRefreshBtn');
const briefMsgEl      = $('#briefMsg');
const briefPreviewEl  = $('#briefPreview');

/* --- Paramètres Brief (optionnel) --- */
const dlgBriefParam   = $('#dlg-brief-param');
const bpUserName      = $('#bpUserName');
const bpNotes         = $('#bpNotes');
const bpTargetSales   = $('#bpTargetSales');
const bpTargetVisits  = $('#bpTargetVisits');
const bpExamples      = $('#bpExamples');
const bpSuggestBtn    = $('#bpSuggestBtn');
const bpTestBtn       = $('#bpTestBtn');
const bpMsgEl         = $('#bpMsg');

/* =======================
   État
   ======================= */
let history = [];                      // [{role, content}]
let lastMsgMeta = { role: null, t: 0 };
let memEnabled = true;
let memSummary = "";
let sending = false;

/* Focus card state */
let openDialog = null;
let lastTrigger = null;
let releaseFocusTrap = null;

/* Presets cache */
let PRESETS_CACHE = null;

/* Brief state (local) */
let briefTemplate = [];   // tableau de lignes
let briefClockTimer = null;
let briefParams = {
  userName: 'Alice',
  notes: '',
  targets: { sales: 180, visits: 900 },
  examples: ''
};

/* =======================
   Persistance
   ======================= */
const STORAGE = {
  load(){
    try{
      const s = JSON.parse(localStorage.getItem('imchat_v2') || '{}');

      // auto-clear après 24h
      const now = Date.now();
      const last = Number(s.historyAt || 0);
      const olderThan24h = !last || (now - last) > 24*3600*1000;

      history = olderThan24h ? [] : (s.history || []);
      if (s.role){ systemPromptEl && (systemPromptEl.value = s.role); rememberRole && (rememberRole.checked = true); }
      if (s.model && modelEl) modelEl.value = s.model;
      if (typeof s.useProxy === 'boolean' && useProxyEl) useProxyEl.checked = s.useProxy;
      if (s.apiKey && apiKeyEl) apiKeyEl.value = s.apiKey;
      if (s.proxySecret && proxySecretEl) proxySecretEl.value = s.proxySecret;

      const mem = JSON.parse(localStorage.getItem('imchat_memory') || '{}');
      memEnabled = typeof mem.enabled === 'boolean' ? mem.enabled : true;
      memSummary = olderThan24h ? "" : (mem.summary || "");

      // thème
      const t = localStorage.getItem('imchat_theme')
        || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
      document.body.dataset.theme = t;

      // brief template
      const bt = JSON.parse(localStorage.getItem('imchat_brief_tpl') || '[]');
      if (Array.isArray(bt)) briefTemplate = bt;

      // paramètres brief
      const bp = JSON.parse(localStorage.getItem('imchat_brief_params') || '{}');
      briefParams = {
        userName: bp.userName ?? 'Alice',
        notes: bp.notes ?? '',
        targets: {
          sales: Number(bp?.targets?.sales ?? 180),
          visits: Number(bp?.targets?.visits ?? 900),
        },
        examples: bp.examples ?? ''
      };
      // hydrate UI si présent
      if (bpUserName)  bpUserName.value = briefParams.userName;
      if (bpNotes)     bpNotes.value = briefParams.notes;
      if (bpTargetSales) bpTargetSales.value = briefParams.targets.sales;
      if (bpTargetVisits) bpTargetVisits.value = briefParams.targets.visits;
      if (bpExamples && !bp.examples) bpExamples.value = bpExamples.value;
      if (bpExamples && bp.examples)  bpExamples.value = bp.examples;

    }catch{}
  },
  save(){
    localStorage.setItem('imchat_v2', JSON.stringify({
      history,
      historyAt: Date.now(),
      role: rememberRole?.checked ? (systemPromptEl?.value || '') : '',
      model: modelEl?.value,
      useProxy: !!useProxyEl?.checked,
      apiKey: apiKeyEl?.value || '',
      proxySecret: proxySecretEl?.value || ''
    }));
    localStorage.setItem('imchat_memory', JSON.stringify({
      enabled: memEnabled,
      summary: memSummary
    }));
    localStorage.setItem('imchat_brief_tpl', JSON.stringify(briefTemplate || []));
    localStorage.setItem('imchat_brief_params', JSON.stringify(briefParams || {}));
  }
};

/* =======================
   Injection UI
   ======================= */
function injectUIOnce(){
  if (!$('#tok')) {
    const tok = document.createElement('div');
    tok.id = 'tok';
    tok.className = 'muted';
    tok.style.fontSize = '12px';
    tok.style.margin = '0 4px';
    $('.composer')?.appendChild(tok);
  }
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
  const role = systemPromptEl?.value?.trim() || "";
  const model = modelEl?.value || "gpt-4o-mini";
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
function autoresize(){ if (!input) return; input.style.height='auto'; input.style.height=Math.min(input.scrollHeight,180)+'px'; }
function openRole(){ rolePanel?.classList.add('open'); overlay?.classList.add('show'); rolePanel?.setAttribute('aria-hidden','false'); }
function closeRolePanel(){ rolePanel?.classList.remove('open'); overlay?.classList.remove('show'); rolePanel?.setAttribute('aria-hidden','true'); }
function disableUI(b){ if (input) input.disabled=b; if (sendBtn) sendBtn.disabled=b; }

/* iOS clavier padding dynamique */
(function initKeyboardPadding(){
  if (!controlsEl || !window.visualViewport) return;
  const update = () => {
    const kb = Math.max(0, innerHeight - window.visualViewport.height);
    controlsEl.style.paddingBottom = `calc(14px + env(safe-area-inset-bottom) + ${kb}px)`;
  };
  window.visualViewport.addEventListener('resize', update);
  window.visualViewport.addEventListener('scroll', update);
  update();
})();

/* =======================
   Tokens UI
   ======================= */
function estimateMessagesTokens(messages){
  let total = 0;
  for (const m of messages) total += MSG_OVERHEAD + estTokensText(m.content) + 1;
  return total;
}
function buildMessagesForAPI(userText){
  const msgs = [];
  const sys = systemPromptEl?.value?.trim();
  if (sys) msgs.push({ role:'system', content: sys });
  if (memEnabled && memSummary){
    msgs.push({ role:'system', content: `Mémoire conversationnelle :\n${memSummary}` });
  }
  const recent = history.length > HISTORY_RECENT_KEEP ? history.slice(-HISTORY_RECENT_KEEP) : history;
  msgs.push(...recent);
  if (userText) msgs.push({ role:'user', content: userText });
  return msgs;
}
function renderTokenLine(){
  const tokEl = $('#tok'); if (!tokEl || !input) return;
  const current = estTokensText(input.value || '');
  const reqMsgs = buildMessagesForAPI(input.value || '');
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
  return { signal: ctrl.signal, run: promiseFactory(ctrl.signal).finally(()=>clearTimeout(timer)), abort: ()=>ctrl.abort() };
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
   Mémoire locale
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
Fais un résumé structuré (puces brèves), ≤ ${SUMMARY_MAX_CHARS} caractères.` },
    { role: 'user', content: `Conversation à condenser:\n${convText}` }
  ];

  try{
    const json = await fetchJSON(sumMessages, {
      model: modelEl?.value || 'gpt-4o-mini',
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
  }catch(e){ console.warn('Résumé mémoire échoué:', e?.message || e); }
  return false;
}

/* =======================
   Brief du jour – logique locale
   ======================= */
function escapeHtml(s=''){ return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m])); }
function getByPath(obj, path){ return path.split('.').reduce((o,k)=> (o && (k in o)) ? o[k] : undefined, obj); }

/* Démo données locales */
function demoMetricsToday(){
  const base = JSON.parse(localStorage.getItem('imchat_demo_today') || '{}');
  if (!base.t0){
    const seed = {
      t0: Date.now(),
      sales:  Math.floor(80 + Math.random()*60),
      orders: Math.floor(20 + Math.random()*20),
      visitors: Math.floor(400 + Math.random()*250),
      avg: +(20 + Math.random()*15).toFixed(2),
      signups: Math.floor(2 + Math.random()*8),
      top: ['Pizza 4 fromages','Burger maison','Pad Thaï','Tacos','Sushi mix'][Math.floor(Math.random()*5)]
    };
    localStorage.setItem('imchat_demo_today', JSON.stringify(seed));
    return seed;
  }
  base.sales   += Math.random() < 0.45 ? 1 : 0;
  base.orders  += Math.random() < 0.25 ? 1 : 0;
  base.visitors+= Math.random() < 0.7  ? 1 : 0;
  localStorage.setItem('imchat_demo_today', JSON.stringify(base));
  return base;
}
function demoMetricsYesterday(){
  return {
    sales:  Math.floor(120 + Math.random()*40),
    orders: Math.floor(30 + Math.random()*20),
    visitors: Math.floor(600 + Math.random()*200),
    avg: +(18 + Math.random()*12).toFixed(2),
    signups: Math.floor(3 + Math.random()*7),
    top: ['Pizza 4 fromages','Burger maison','Pad Thaï','Tacos','Sushi mix'][Math.floor(Math.random()*5)]
  };
}

/* Dataset complet pour template */
function buildBriefDataset(){
  const y = demoMetricsYesterday();
  const t = demoMetricsToday();
  return {
    userName: briefParams.userName || '—',
    notes: briefParams.notes || '',
    yesterday: y,
    today: { ...t, targets: { sales: Number(briefParams.targets.sales||0), visits: Number(briefParams.targets.visits||0) } }
  };
}

/* Rendu panneaux */
function renderTodayMetrics(d){
  if (!briefTodayList) return;
  briefTodayList.innerHTML = `
    <li><span>Ventes</span><strong>${d.sales}</strong></li>
    <li><span>Commandes</span><strong>${d.orders}</strong></li>
    <li><span>Visiteurs</span><strong>${d.visitors}</strong></li>
    <li><span>Panier moyen</span><strong>${d.avg} €</strong></li>
    <li><span>Inscriptions</span><strong>${d.signups}</strong></li>
    <li><span>Top produit</span><strong>${escapeHtml(d.top)}</strong></li>
  `;
}
function renderYesterdaySummary(d){
  if (!briefYesterEl) return;
  briefYesterEl.innerHTML = `
    <div class="muted">Résumé (données démo locales)</div>
    <div class="block-content">
      • Ventes: <strong>${d.sales}</strong><br/>
      • Commandes: <strong>${d.orders}</strong><br/>
      • Visiteurs: <strong>${d.visitors}</strong><br/>
      • Panier moyen: <strong>${d.avg} €</strong><br/>
      • Inscriptions: <strong>${d.signups}</strong><br/>
      • Top produit: <strong>${escapeHtml(d.top)}</strong>
    </div>
  `;
}

/* Template JSON à trous */
function renderFromTemplate(lines=[], dataset={}){
  if (!Array.isArray(lines)) return [];
  const flatSeq = [
    dataset?.yesterday?.sales ?? dataset.sales,
    dataset?.yesterday?.orders ?? dataset.orders,
    dataset?.yesterday?.visitors ?? dataset.visitors,
    dataset?.today?.avg ?? dataset.avg,
    dataset?.today?.signups ?? dataset.signups,
    dataset?.today?.top ?? dataset.top
  ];
  return lines.map(line=>{
    let out = String(line);
    out = out.replace(/\{([^}]+)\}/g, (_, path) => {
      const v = getByPath(dataset, path.trim());
      return (v===undefined || v===null) ? '' : String(v);
    });
    let i=0;
    out = out.replace(/\[\]/g, ()=> (flatSeq[i++] ?? ''));
    return out;
  });
}
function validateTemplateAgainst(dataset, lines){
  const missing = new Set();
  const used = new Set();
  for (const line of (lines||[])){
    const m = String(line).match(/\{([^}]+)\}/g) || [];
    for (const raw of m){
      const key = raw.slice(1,-1).trim();
      used.add(key);
      const v = getByPath(dataset, key);
      if (v===undefined || v===null || v==='') missing.add(key);
    }
  }
  return { used:[...used], missing:[...missing] };
}
function setBriefState(state, detail=''){
  if (!briefStateEl) return;
  let label = 'Gris';
  if (state === 'green') label = 'Feu vert';
  else if (state === 'orange') label = 'Orange';
  else if (state === 'gray') label = 'Gris';
  briefStateEl.textContent = label;
  if (briefMsgEl){
    briefMsgEl.textContent = detail || '';
    if (detail) setTimeout(()=> briefMsgEl.textContent='', 4000);
  }
}
function renderBriefPreview(){
  const ds = buildBriefDataset();
  renderYesterdaySummary(ds.yesterday);
  renderTodayMetrics(ds.today);

  const { missing } = validateTemplateAgainst(ds, briefTemplate);
  if (!briefTemplate.length) setBriefState('gray', 'Aucun template validé pour l’instant.');
  else if (missing.length) setBriefState('orange', `Champs manquants: ${missing.slice(0,6).join(', ')}${missing.length>6?'…':''}`);
  else setBriefState('green', 'OK');

  if (briefPreviewEl){
    const out = renderFromTemplate(briefTemplate, ds);
    briefPreviewEl.innerHTML = out.map(s=>`<div>${escapeHtml(s)}</div>`).join('');
    localStorage.setItem('imchat_brief_last_generated', JSON.stringify({date: new Date().toISOString(), out}));
  }
}

/* =======================
   Focus cards open/close + beam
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
function openFocus(id, trigger, evt){
  const card = document.getElementById(id);
  if (!card) return;
  if (openDialog && openDialog !== card) closeFocus();

  lastTrigger = trigger || null;
  document.body.classList.add('modal-open');
  document.querySelector('.app')?.setAttribute('aria-hidden','true');
  rolePanel?.setAttribute('aria-hidden','true');

  card.hidden = false;
  focusShade?.classList.remove('hidden');
  focusShade?.setAttribute('aria-hidden','false');

  // ripple + beam
  const fromRect = (trigger?.getBoundingClientRect && trigger.getBoundingClientRect()) ||
                   {left: innerWidth/2, top: innerHeight-40, width: 1, height: 1};
  if (!prefersReduced()){
    const clickX = evt?.clientX ?? (fromRect.left + fromRect.width/2);
    const clickY = evt?.clientY ?? (fromRect.top  + fromRect.height/2);
    showRippleAt(clickX, clickY);
    animateBeam(fromRect, { x: innerWidth/2, y: innerHeight/2 });
  }

  // animation de la carte
  if (!prefersReduced()){
    const toRect = card.getBoundingClientRect();
    const dx = fromRect.left - toRect.left + (fromRect.width - toRect.width)/2;
    const dy = fromRect.top  - toRect.top  + (fromRect.height - toRect.height)/2;
    const sx = Math.max(0.3, fromRect.width  / Math.max(1,toRect.width));
    const sy = Math.max(0.3, fromRect.height / Math.max(1,toRect.height));
    card.style.transformOrigin = 'top left';
    card.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    card.style.opacity = '0.001';
    card.getBoundingClientRect();
    card.style.transition = 'transform var(--popup-in) var(--popup-ease), opacity 140ms ease-out';
    requestAnimationFrame(()=>{
      card.style.transform = 'translate(0,0) scale(1,1)';
      card.style.opacity = '1';
    });
  }
  card.classList.add('glow','is-open');

  releaseFocusTrap = trapFocus(card);
  getFocusable(card)[0]?.focus?.({preventScroll:true});
  openDialog = card;

  if (id === 'dlg-api') injectUIOnce();
  if (id === 'dlg-presets') loadPresetsOnce();
  if (id === 'dlg-brief') initBriefCard();
}
function closeFocus(){
  if (!openDialog) return;

  if (!prefersReduced() && lastTrigger){
    const toRect = (lastTrigger.getBoundingClientRect && lastTrigger.getBoundingClientRect()) ||
                   {left: innerWidth/2, top: innerHeight-40, width: 1, height: 1};
    const fromRect = openDialog.getBoundingClientRect();
    const dx = toRect.left - fromRect.left + (toRect.width - fromRect.width)/2;
    const dy = toRect.top  - fromRect.top  + (toRect.height - fromRect.height)/2;
    const sx = Math.max(0.3, toRect.width  / Math.max(1,fromRect.width));
    const sy = Math.max(0.3, toRect.height / Math.max(1,fromRect.height));
    openDialog.style.transformOrigin = 'top left';
    openDialog.style.transition = 'transform var(--popup-out) var(--popup-ease), opacity 120ms ease-in';
    requestAnimationFrame(()=>{
      openDialog.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      openDialog.style.opacity = '0';
    });
    setTimeout(() => finalizeClose(), 240);
  } else {
    finalizeClose();
  }

  function finalizeClose(){
    openDialog.hidden = true;
    openDialog.classList.remove('glow','is-open');
    openDialog.style.transition = openDialog.style.transform = openDialog.style.opacity = '';
    focusShade?.classList.add('hidden');
    focusShade?.setAttribute('aria-hidden','true');

    document.body.classList.remove('modal-open');
    document.querySelector('.app')?.setAttribute('aria-hidden','false');
    rolePanel?.setAttribute('aria-hidden','false');

    releaseFocusTrap?.(); releaseFocusTrap = null;
    lastTrigger?.focus?.({preventScroll:true});
    openDialog = null;

    if (briefClockTimer){ clearInterval(briefClockTimer); briefClockTimer = null; }
  }
}

/* =======================
   FLYCARDS — ouvrir n'importe quel .brief-block au CENTRE
   ======================= */
const FLY = { shade:null, layer:null, wrap:null, beam:null, active:null, placeholder:null };

function createFlyInfra(){
  if (!FLY.shade){
    const shade = document.createElement('div');
    shade.className = 'fly-shade';
    shade.addEventListener('click', closeFlycard);
    document.body.appendChild(shade);
    FLY.shade = shade;
  }
  if (!FLY.layer){
    const layer = document.createElement('div');
    layer.className = 'fly-layer';
    const beam = document.createElement('div');
    beam.className = 'fly-beam';
    layer.appendChild(beam);
    document.body.appendChild(layer);
    FLY.layer = layer;
    FLY.beam = beam;
  }
}

function openFlycardFrom(block, trigger){
  if (!block || FLY.active) return;
  createFlyInfra();

  // Mesures initiales
  const r = block.getBoundingClientRect();
  const vw = Math.min(920, Math.floor(window.innerWidth * 0.92));
  const vh = Math.min( Math.floor(window.innerHeight * 0.86), 820 );
  const cx = Math.round((window.innerWidth - vw)/2);
  const cy = Math.round((window.innerHeight - vh)/2);

  // Placeholder pour remettre le bloc à sa place au close
  const ph = document.createElement('div');
  ph.style.width = r.width+'px';
  ph.style.height = r.height+'px';
  ph.className = 'fly-placeholder';
  block.parentNode.insertBefore(ph, block);

  // Conteneur & carte
  const wrap = document.createElement('div');
  wrap.className = 'fly-wrap';
  wrap.style.top = r.top+'px';
  wrap.style.left = r.left+'px';
  wrap.style.width = r.width+'px';
  wrap.style.height = r.height+'px';

  const card = document.createElement('div');
  card.className = 'fly-card';
  card.style.width = '100%';
  card.style.height = '100%';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'fly-close';
  closeBtn.type = 'button';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', closeFlycard);

  document.body.appendChild(wrap);
  wrap.appendChild(card);
  card.appendChild(closeBtn);

  // Déplace VRAI nœud (handlers conservés)
  block.classList.add('as-modal');
  card.appendChild(block);

  // Ligne verte (beam)
  const y = Math.max(0, Math.min(window.innerHeight-2, r.top + Math.min(r.height, 46)));
  FLY.beam.style.top = y+'px';
  FLY.beam.style.left = '0';
  FLY.beam.style.width = '0';
  FLY.beam.style.opacity = '1';
  FLY.beam.style.transform = 'scaleX(0.0001)';
  requestAnimationFrame(()=>{
    FLY.beam.style.transition = 'transform 320ms var(--popup-ease)';
    FLY.beam.style.transform = `translateX(0) scaleX(${window.innerWidth||1})`;
  });

  // Fade fond
  document.body.classList.add('modal-open');
  FLY.shade.classList.add('show');

  // Animation vers centre
  const doAnim = !prefersReduced();
  if (doAnim){
    wrap.style.transition = `top var(--popup-in) var(--popup-ease), left var(--popup-in) var(--popup-ease), width var(--popup-in) var(--popup-ease), height var(--popup-in) var(--popup-ease)`;
  }
  requestAnimationFrame(()=>{
    wrap.style.top = cy+'px';
    wrap.style.left = cx+'px';
    wrap.style.width = vw+'px';
    wrap.style.height = vh+'px';
  });

  // Accessibilité
  const onKey = (e)=>{ if (e.key === 'Escape') closeFlycard(); };
  document.addEventListener('keydown', onKey);

  // State
  FLY.active = { block, wrap, card, closeBtn, onKey };
  FLY.placeholder = ph;

  // Force l’ouverture du contenu à l’intérieur
  const content = block.querySelector('.block-content');
  if (content){
    content.classList.add('open');
    content.style.maxHeight = 'none';
  }
}

function closeFlycard(){
  if (!FLY.active) return;
  const { block, wrap, onKey } = FLY.active;
  document.removeEventListener('keydown', onKey);

  // Mesure cible : l’emplacement du placeholder
  const ph = FLY.placeholder;
  const t = ph.getBoundingClientRect();

  const doAnim = !prefersReduced();
  if (doAnim){
    wrap.style.transition = `top var(--popup-out) var(--popup-ease), left var(--popup-out) var(--popup-ease), width var(--popup-out) var(--popup-ease), height var(--popup-out) var(--popup-ease)`;
  }
  requestAnimationFrame(()=>{
    wrap.style.top = t.top+'px';
    wrap.style.left = t.left+'px';
    wrap.style.width = t.width+'px';
    wrap.style.height = t.height+'px';
    // Rétracte la ligne
    FLY.beam.style.transition = 'transform 220ms var(--popup-ease)';
    FLY.beam.style.transform = 'scaleX(0.0001)';
  });

  const cleanup = ()=>{
    // Remettre le bloc à sa place
    ph.parentNode.insertBefore(block, ph);
    ph.remove();
    block.classList.remove('as-modal');

    // Replier le contenu (pour éviter l’impression d’entre-ouvert)
    const content = block.querySelector('.block-content');
    if (content){
      content.classList.remove('open');
      content.style.maxHeight = '0px';
    }

    wrap.remove();
    FLY.shade.classList.remove('show');
    document.body.classList.remove('modal-open');

    FLY.active = null;
    FLY.placeholder = null;
    FLY.beam.style.width = '0';
  };

  if (doAnim){ setTimeout(cleanup, 210); } else { cleanup(); }
}

/* =======================
   Accordéon “Brief du jour”
   — clique normal => flycard au centre
   — Shift+clic    => accordéon local
   ======================= */
function setAccordionState(titleEl, contentEl, open, instant=false){
  titleEl.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    contentEl.classList.add('open');
    const h = contentEl.scrollHeight;
    contentEl.style.maxHeight = (instant ? h : 0) + 'px';
    if (!instant) requestAnimationFrame(() => { contentEl.style.maxHeight = h + 'px'; });
  } else {
    contentEl.style.maxHeight = contentEl.scrollHeight + 'px';
    requestAnimationFrame(() => {
      contentEl.style.maxHeight = '0px';
      contentEl.classList.remove('open');
    });
  }
}
function setupBriefAccordion(){
  const container = document.querySelector('#dlg-brief');
  if (!container) return;

  const blocks = container.querySelectorAll('.brief-block');
  blocks.forEach((blk, i) => {
    let title = blk.querySelector('.block-title');
    if (!title) return;

    // Upgrade → <button>
    if (title.tagName !== 'BUTTON') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = title.className;
      btn.innerHTML = title.innerHTML;
      title.replaceWith(btn);
      title = btn;
    }

    const content = blk.querySelector('.block-content');
    if (!content) return;

    if (!content.id) content.id = `brief-acc-${i}`;
    title.setAttribute('aria-controls', content.id);

    // Tout fermé par défaut
    setAccordionState(title, content, false, /*instant*/true);

    // Clic : flycard ; Shift+clic : accordéon local
    title.addEventListener('click', (e)=>{
      e.preventDefault();
      if (e.shiftKey){
        const willOpen = title.getAttribute('aria-expanded') !== 'true';
        setAccordionState(title, content, willOpen);
        return;
      }
      openFlycardFrom(blk, title);
    });
  });

  window.addEventListener('resize', () => {
    document.querySelectorAll('#dlg-brief .block-content.open').forEach(c => {
      c.style.maxHeight = c.scrollHeight + 'px';
    });
  }, { passive: true });
}

function initBriefCard(){
  if (briefThemeEl) briefThemeEl.textContent = document.body.dataset.theme === 'light' ? 'Clair' : 'Sombre';
  if (briefModeEl)  briefModeEl.textContent  = 'Auto';

  if (briefClockEl){
    briefClockEl.textContent = fmtTime(new Date());
    if (briefClockTimer) clearInterval(briefClockTimer);
    briefClockTimer = setInterval(()=>{
      briefClockEl.textContent = fmtTime(new Date());
      renderTodayMetrics(demoMetricsToday());
    }, 1000);
  }

  if (briefTplEl){
    if (Array.isArray(briefTemplate) && briefTemplate.length){
      briefTplEl.value = JSON.stringify(briefTemplate, null, 2);
    } else {
      const example = [
        "Bonjour {userName} 👋",
        "Hier: ventes {yesterday.sales}, commandes {yesterday.orders}, visiteurs {yesterday.visitors}.",
        "Aujourd’hui: objectifs {today.targets.sales} ventes, {today.targets.visits} visites.",
        "Top produit: {today.top}.",
        "Note: {notes}"
      ];
      briefTplEl.value = JSON.stringify(example, null, 2);
    }
  }

  renderBriefPreview();
  setupBriefAccordion();
}

/* =======================
   Presets
   ======================= */
const presetsBody = $('#dlg-presets .focuscard-body');
async function loadPresetsOnce(){
  try{
    if (PRESETS_CACHE) { renderPresets(PRESETS_CACHE); return; }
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
    listEl.querySelectorAll('.section-btn').forEach(card=>{
      card.addEventListener('click', (e)=>{
        if (e.target.closest('button')) return;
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

/* =======================
   Actions Brief
   ======================= */
briefValidateBt?.addEventListener('click', ()=>{
  try{
    const raw = briefTplEl.value.trim();
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.every(x=>typeof x === 'string')) {
      alert('Le template doit être un tableau JSON de chaînes.');
      return;
    }
    briefTemplate = arr;
    STORAGE.save();
    briefValidateBt.textContent = 'Enregistré ✓';
    setTimeout(()=>briefValidateBt.textContent='Valider ce template', 1200);
    renderBriefPreview();
  }catch(e){ alert('JSON invalide : ' + e.message); }
});
briefRefreshBt?.addEventListener('click', ()=>{
  renderBriefPreview();
  if (briefMsgEl){ briefMsgEl.textContent = 'Données rafraîchies'; setTimeout(()=> briefMsgEl.textContent = '', 1200); }
});

/* =======================
   Paramètres Brief (optionnel)
   ======================= */
function saveParamsFromUI(){
  briefParams.userName = (bpUserName?.value || '').trim();
  briefParams.notes = (bpNotes?.value || '').trim();
  briefParams.targets.sales = Number(bpTargetSales?.value || 0);
  briefParams.targets.visits = Number(bpTargetVisits?.value || 0);
  briefParams.examples = (bpExamples?.value || '').trim();
  STORAGE.save();
}
bpUserName?.addEventListener('input', saveParamsFromUI);
bpNotes?.addEventListener('input', saveParamsFromUI);
bpTargetSales?.addEventListener('input', saveParamsFromUI);
bpTargetVisits?.addEventListener('input', saveParamsFromUI);
bpExamples?.addEventListener('input', saveParamsFromUI);

bpTestBtn?.addEventListener('click', ()=>{
  try{
    saveParamsFromUI();
    const raw = briefTplEl.value.trim();
    const arr = JSON.parse(raw);
    const ds = buildBriefDataset();
    const { missing } = validateTemplateAgainst(ds, arr);
    if (!arr.length){
      setBriefState('gray', 'Aucun template.');
      bpMsgEl && (bpMsgEl.textContent = 'Aucun template à tester.');
      return;
    }
    if (missing.length){
      setBriefState('orange', `Champs manquants: ${missing.join(', ')}`);
      bpMsgEl && (bpMsgEl.textContent = 'Test: des champs manquent (Orange).');
    } else {
      setBriefState('green', 'OK');
      bpMsgEl && (bpMsgEl.textContent = 'Test OK (Feu vert).');
    }
    setTimeout(()=> bpMsgEl && (bpMsgEl.textContent=''), 2500);
    briefTemplate = arr;
    renderBriefPreview();
    STORAGE.save();
  }catch(e){
    bpMsgEl && (bpMsgEl.textContent = 'Template invalide: ' + e.message);
    setTimeout(()=> bpMsgEl && (bpMsgEl.textContent=''), 4000);
  }
});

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
   Envoi chat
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
      model: modelEl?.value || 'gpt-4o-mini',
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
   Événements globaux
   ======================= */
input?.addEventListener('input', ()=>{ autoresize(); if (sendBtn) sendBtn.disabled = !input.value.trim(); renderTokenLine(); });
input?.addEventListener('keydown', (e)=>{ if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); } });
sendBtn?.addEventListener('click', send);

roleBtn?.addEventListener('click', openRole);
closeRole?.addEventListener('click', closeRolePanel);
overlay?.addEventListener('click', closeRolePanel);
document.addEventListener('keydown', (e)=>{
  if (e.key === 'Escape' && openDialog){ e.preventDefault(); closeFocus(); return; }
  if (e.key === 'Escape' && rolePanel?.classList.contains('open')) closeRolePanel();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openRole(); }
});
clearRole?.addEventListener('click', ()=>{ if (!systemPromptEl) return; systemPromptEl.value=''; STORAGE.save(); updateStatus(); renderTokenLine(); });

document.querySelectorAll('.chip').forEach(chip=>{
  chip.addEventListener('click', ()=>{
    if (!systemPromptEl) return;
    systemPromptEl.value = chip.dataset.text || '';
    rememberRole.checked = true;
    STORAGE.save(); updateStatus(); renderTokenLine();
  });
});

clearBtn?.addEventListener('click', ()=>{
  if (confirm('Effacer la conversation ?')){
    history = []; memSummary = ""; lastMsgMeta = {role:null,t:0};
    thread.innerHTML=''; STORAGE.save(); renderTokenLine(); updateStatus();
  }
});
exportBtn?.addEventListener('click', ()=>{
  const data = {
    exportedAt: new Date().toISOString(),
    system: systemPromptEl?.value?.trim() || '',
    model: modelEl?.value || '',
    memory: { enabled: memEnabled, summary: memSummary },
    history
  };
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href=url; a.download='chat-export.json'; a.click(); URL.revokeObjectURL(url);
});

thread?.addEventListener('scroll', ()=>{ jumpBtn?.classList.toggle('hidden', atBottom()); });
jumpBtn?.addEventListener('click', ()=>{ thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' }); });

themeBtn?.addEventListener('click', ()=>{
  const next = (document.body.dataset.theme === 'light') ? 'dark' : 'light';
  document.body.dataset.theme = next;
  localStorage.setItem('imchat_theme', next);
});

/* Passe l’event click pour ripple/beam + ouverture des fiches */
sectionBtns.forEach(btn=>{
  btn.addEventListener('click', (e)=> openFocus(btn.dataset.open, btn, e));
});
focusShade?.addEventListener('click', closeFocus);
document.querySelectorAll('[data-close]').forEach(btn=>{
  btn.addEventListener('click', closeFocus);
});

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
