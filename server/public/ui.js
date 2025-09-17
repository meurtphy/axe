// ui.js — couche interface (DOM) — ES module
import {
  state, on, emit, snapshot, save,
  setSystemPrompt, setModel, setUseProxy, setApiKey, setProxySecret,
  setMemoryEnabled, purgeMemorySummary, setTheme,
  estimateTokensForInput
} from './core.js';

/* =======================
   Helpers UI & animation
   ======================= */
const $ = (s, r = document) => r.querySelector(s);
const fmtTime = (d = new Date()) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const prefersReduced = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ===== Effets néon: beam + ripple (auto-CSS inline) ===== */
function ensureEphemeralStyles() {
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
function ensureBeam() {
  ensureEphemeralStyles();
  let el = document.querySelector('.neon-beam');
  if (!el) {
    el = document.createElement('div');
    el.className = 'neon-beam';
    document.body.appendChild(el);
  }
  return el;
}
function showRippleAt(x, y) {
  ensureEphemeralStyles();
  const r = document.createElement('div');
  r.className = 'trigger-ripple';
  r.style.setProperty('--x', `${x}px`);
  r.style.setProperty('--y', `${y}px`);
  document.body.appendChild(r);
  r.addEventListener('animationend', () => r.remove(), { once: true });
}
function centerOfRect(rc) { return { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 }; }
function animateBeam(fromRect, toPoint) {
  const beam = ensureBeam();
  const a = centerOfRect(fromRect);
  const b = toPoint || { x: innerWidth / 2, y: innerHeight / 2 };
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);

  beam.style.transition = 'none';
  beam.style.opacity = '1';
  beam.style.width = `${Math.max(1, len)}px`;
  beam.style.transform = `translate(${a.x}px, ${a.y}px) rotate(${ang}rad) scaleX(0.0001)`;
  // kick
  beam.getBoundingClientRect();
  beam.style.transition = 'transform 360ms var(--popup-ease), opacity 260ms ease';
  beam.style.transform = `translate(${a.x}px, ${a.y}px) rotate(${ang}rad) scaleX(1)`;
  clearTimeout(animateBeam._t1); clearTimeout(animateBeam._t2);
  animateBeam._t1 = setTimeout(() => beam.style.opacity = '0', 420);
  animateBeam._t2 = setTimeout(() => { beam.removeAttribute('style'); }, 760);
}

/* =======================
   Références DOM
   ======================= */
const thread = $('#thread');
const tplUser = $('#tpl-user');
const tplAsst = $('#tpl-assistant');
const input = $('#input');
const sendBtn = $('#sendBtn');
const typing = $('#typing');

const roleBtn = $('#roleBtn');
const rolePanel = $('#rolePanel');
const overlay = $('#overlay');
const closeRole = $('#closeRole');
const clearRole = $('#clearRole');

const systemPromptEl = $('#systemPrompt');
const rememberRole = $('#rememberRole');

const apiKeyEl = $('#apiKey');
const modelEl = $('#model');
const useProxyEl = $('#useProxy');

const clearBtn = $('#clearBtn');
const exportBtn = $('#exportBtn');

const proxySecretEl = $('#proxySecret');

const statusEl = $('#status');
const jumpBtn = $('#jumpBtn');
const themeBtn = $('#themeBtn');
const controlsEl = $('.controls');

const focusShade = $('#focusShade');
const sectionBtns = document.querySelectorAll('.section-btn');

/* =======================
   UI helpers
   ======================= */
function atBottom() {
  return Math.abs(thread.scrollHeight - thread.scrollTop - thread.clientHeight) < 40;
}
function ensureDaySeparator(now = new Date()) {
  const last = thread.querySelector('.day-sep:last-of-type');
  const lastText = last?.dataset?.d || '';
  const label = now.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' });
  if (label !== lastText) {
    const div = document.createElement('div');
    div.className = 'day-sep';
    div.dataset.d = label;
    div.innerHTML = `<span>${label}</span>`;
    thread.appendChild(div);
  }
}
function appendMsg(role, text) {
  ensureDaySeparator(new Date());
  const tpl = role === 'user' ? tplUser : tplAsst;
  const node = tpl.content.firstElementChild.cloneNode(true);
  node.querySelector('.bubble').textContent = text;

  // compact si même rôle proche dans le temps
  const now = Date.now();
  appendMsg._meta = appendMsg._meta || { role: null, t: 0 };
  const lastMeta = appendMsg._meta;
  const sameRole = lastMeta.role === role;
  const compact = sameRole && (now - lastMeta.t <= 120000);
  if (compact) node.classList.add('compact');
  if (role === 'assistant' && compact) node.classList.add('continued');

  node.querySelector('time').textContent = compact ? '' : fmtTime();
  appendMsg._meta = { role, t: now };

  const stick = atBottom();
  thread.appendChild(node);
  if (stick) thread.scrollTop = thread.scrollHeight;
  return node;
}
function showTyping(v) { typing?.classList.toggle('hidden', !v); }
function autoresize() {
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 180) + 'px';
}
function openRole() {
  rolePanel?.classList.add('open');
  overlay?.classList.add('show');
  rolePanel?.setAttribute('aria-hidden', 'false');
}
function closeRolePanel() {
  rolePanel?.classList.remove('open');
  overlay?.classList.remove('show');
  rolePanel?.setAttribute('aria-hidden', 'true');
}
function disableComposer(b) {
  if (input) input.disabled = b;
  if (sendBtn) sendBtn.disabled = b;
}

/* iOS clavier padding dynamique */
(function initKeyboardPadding() {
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
   Ligne tokens & statut
   ======================= */
function renderTokenLine() {
  const tokEl = $('#tok'); if (!tokEl || !input) return;
  const { messageTokens, requestTokens, nearLimit } = estimateTokensForInput(input.value || '');
  tokEl.textContent = `≈ ${messageTokens} tokens (message) · ≈ ${requestTokens} tokens (requête)` + (nearLimit ? ' ⚠︎ proche de la limite' : '');
}
function updateStatus() {
  if (!statusEl) return;
  const role = (systemPromptEl?.value || state.systemPrompt || '').trim();
  const model = state.model || 'gpt-4o-mini';
  const mem = state.mem.enabled ? (state.mem.summary ? '· Mémoire: ON✓' : '· Mémoire: ON') : '· Mémoire: OFF';
  statusEl.textContent = (role ? `Rôle: ${role.slice(0, 40)}` : 'Rôle: défaut') + ` · ${model} ${mem}`;
  statusEl.title = role || 'Rôle: défaut';
}

/* =======================
   Injection UI (mémoire + compteur tokens)
   ======================= */
function injectUIOnce() {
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
        <input id="memToggle" type="checkbox" ${state.mem.enabled ? 'checked' : ''} />
        <span>Mémoire locale (résumé auto)</span>
        <button id="purgeMem" class="ghost small" style="margin-left:auto;">Purger</button>
      `;
      apiCfg.appendChild(wrap);
      $('#memToggle')?.addEventListener('change', (e) => {
        setMemoryEnabled(!!e.target.checked);
        renderTokenLine(); updateStatus();
      });
      $('#purgeMem')?.addEventListener('click', () => {
        purgeMemorySummary(); renderTokenLine(); updateStatus();
      });
    }
  }
}

/* =======================
   Focus cards (ouverture au centre)
   ======================= */
function getFocusable(container) {
  return Array.from(container.querySelectorAll(
    'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])'
  ));
}
function trapFocus(container) {
  const focusables = getFocusable(container);
  if (!focusables.length) return () => {};
  const first = focusables[0], last = focusables[focusables.length - 1];
  function onKey(e) {
    if (e.key !== 'Tab') return;
    if (focusables.length === 1) { e.preventDefault(); return; }
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  container.addEventListener('keydown', onKey);
  return () => container.removeEventListener('keydown', onKey);
}

export let openDialog = null;
let lastTrigger = null;
let releaseFocusTrap = null;

/* ---- Amélioration : toujours centré, grand, zoom CSS (--zoom) ---- */
export function openFocus(id, trigger, evt) {
  const card = document.getElementById(id);
  if (!card) return;
  if (openDialog && openDialog !== card) closeFocus();

  lastTrigger = trigger || null;
  document.body.classList.add('modal-open');
  document.querySelector('.app')?.setAttribute('aria-hidden', 'true');
  rolePanel?.setAttribute('aria-hidden', 'true');

  card.hidden = false;
  focusShade?.classList.remove('hidden');
  focusShade?.setAttribute('aria-hidden', 'false');

  if (!prefersReduced() && trigger?.getBoundingClientRect) {
    const r = trigger.getBoundingClientRect();
    const clickX = r.left + r.width / 2;
    const clickY = r.top + Math.min(r.height, 46);
    showRippleAt(clickX, clickY);
    animateBeam(r, { x: innerWidth / 2, y: innerHeight / 2 });
  }

  // Zoom d’entrée : 0.92 -> 1 (centrage intact via CSS)
  card.style.setProperty('--zoom', '0.92');
  card.getBoundingClientRect(); // flush
  card.classList.add('is-open');
  requestAnimationFrame(() => card.style.setProperty('--zoom', '1'));

  // accessibilité
  releaseFocusTrap = trapFocus(card);
  getFocusable(card)[0]?.focus?.({ preventScroll: true });
  openDialog = card;

  // Injections contextuelles / onglets Brief
  if (id === 'dlg-brief') {
    wireBriefTabs();
    emit('ui:briefOpened');
  }
  if (id === 'dlg-api') injectUIOnce();

  // Notifie autres modules
  emit('ui:dialogOpened', { id });
}
export function closeFocus() {
  if (!openDialog) return;
  const card = openDialog;

  // Zoom out propre
  card.style.setProperty('--zoom', '0.92');
  card.addEventListener('transitionend', onEnd, { once: true });
  card.classList.remove('is-open'); // opacité vers 0

  function onEnd() {
    card.hidden = true;
    card.style.removeProperty('--zoom');

    focusShade?.classList.add('hidden');
    focusShade?.setAttribute('aria-hidden', 'true');

    document.body.classList.remove('modal-open');
    document.querySelector('.app')?.setAttribute('aria-hidden', 'false');
    rolePanel?.setAttribute('aria-hidden', 'false');

    releaseFocusTrap?.(); releaseFocusTrap = null;
    lastTrigger?.focus?.({ preventScroll: true });
    openDialog = null;

    emit('ui:focusClosed');
  }
}

/* =======================
   FLYCARDS — ouvrir n'importe quel .brief-block au CENTRE
   ======================= */
const FLY = { shade: null, layer: null, wrap: null, beam: null, active: null, placeholder: null };

function createFlyInfra() {
  if (!FLY.shade) {
    const shade = document.createElement('div');
    shade.className = 'fly-shade';
    shade.addEventListener('click', closeFlycard);
    document.body.appendChild(shade);
    FLY.shade = shade;
  }
  if (!FLY.layer) {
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

export function openFlycardFrom(block, trigger) {
  if (!block || FLY.active) return;
  createFlyInfra();

  const r = block.getBoundingClientRect();
  const vw = Math.min(920, Math.floor(window.innerWidth * 0.92));
  const vh = Math.min(Math.floor(window.innerHeight * 0.86), 820);
  const cx = Math.round((window.innerWidth - vw) / 2);
  const cy = Math.round((window.innerHeight - vh) / 2);

  const ph = document.createElement('div');
  ph.style.width = r.width + 'px';
  ph.style.height = r.height + 'px';
  ph.className = 'fly-placeholder';
  block.parentNode.insertBefore(ph, block);

  const wrap = document.createElement('div');
  wrap.className = 'fly-wrap';
  wrap.style.top = r.top + 'px';
  wrap.style.left = r.left + 'px';
  wrap.style.width = r.width + 'px';
  wrap.style.height = r.height + 'px';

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

  block.classList.add('as-modal');
  card.appendChild(block);

  const y = Math.max(0, Math.min(window.innerHeight - 2, r.top + Math.min(r.height, 46)));
  FLY.beam.style.top = y + 'px';
  FLY.beam.style.left = '0';
  FLY.beam.style.width = '0';
  FLY.beam.style.opacity = '1';
  FLY.beam.style.transform = 'scaleX(0.0001)';
  requestAnimationFrame(() => {
    FLY.beam.style.transition = 'transform 320ms var(--popup-ease)';
    FLY.beam.style.transform = `translateX(0) scaleX(${window.innerWidth || 1})`;
  });

  document.body.classList.add('modal-open');
  FLY.shade.classList.add('show');

  const doAnim = !prefersReduced();
  if (doAnim) {
    wrap.style.transition = `top var(--popup-in) var(--popup-ease), left var(--popup-in) var(--popup-ease), width var(--popup-in) var(--popup-ease), height var(--popup-in) var(--popup-ease)`;
  }
  requestAnimationFrame(() => {
    wrap.style.top = cy + 'px';
    wrap.style.left = cx + 'px';
    wrap.style.width = vw + 'px';
    wrap.style.height = vh + 'px';
  });

  const onKey = (e) => { if (e.key === 'Escape') closeFlycard(); };
  document.addEventListener('keydown', onKey);

  FLY.active = { block, wrap, card, closeBtn, onKey };
  FLY.placeholder = ph;

  const content = block.querySelector('.block-content');
  if (content) {
    content.classList.add('open');
    content.style.maxHeight = 'none';
  }
}
export function closeFlycard() {
  if (!FLY.active) return;
  const { block, wrap, onKey } = FLY.active;
  document.removeEventListener('keydown', onKey);

  const ph = FLY.placeholder;
  const t = ph.getBoundingClientRect();

  const doAnim = !prefersReduced();
  if (doAnim) {
    wrap.style.transition = `top var(--popup-out) var(--popup-ease), left var(--popup-out) var(--popup-ease), width var(--popup-out) var(--popup-ease), height var(--popup-out) var(--popup-ease)`;
  }
  requestAnimationFrame(() => {
    wrap.style.top = t.top + 'px';
    wrap.style.left = t.left + 'px';
    wrap.style.width = t.width + 'px';
    wrap.style.height = t.height + 'px';
    FLY.beam.style.transition = 'transform 220ms var(--popup-ease)';
    FLY.beam.style.transform = 'scaleX(0.0001)';
  });

  const cleanup = () => {
    ph.parentNode.insertBefore(block, ph);
    ph.remove();
    block.classList.remove('as-modal');

    const content = block.querySelector('.block-content');
    if (content) {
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

  if (doAnim) { setTimeout(cleanup, 210); } else { cleanup(); }
}

/* =======================
   Rendu & Events — Thread
   ======================= */
let currentAssistant = null;
let currentAsstText = '';

function createAssistantBubble() {
  currentAsstText = '';
  currentAssistant = appendMsg('assistant', '');
  return currentAssistant.querySelector('.bubble');
}
function updateAssistantDelta(delta) {
  if (!currentAssistant) createAssistantBubble();
  currentAsstText += (delta || '');
  currentAssistant.querySelector('.bubble').textContent = currentAsstText;
  if (atBottom()) thread.scrollTop = thread.scrollHeight;
}
function finalizeAssistant(text) {
  if (!currentAssistant) createAssistantBubble();
  currentAsstText = text ?? currentAsstText;
  currentAssistant.querySelector('.bubble').textContent = currentAsstText;
  showTyping(false); disableComposer(false);
  currentAssistant = null; currentAsstText = '';
  renderTokenLine(); updateStatus();
}

/* =======================
   Rôle — persistance conditionnelle (rememberRole)
   ======================= */
function patchRolePersistenceForRememberFlag() {
  // Simule “ne persister le rôle que si rememberRole est coché”
  try {
    const raw = localStorage.getItem('imchat_v2') || '{}';
    const data = JSON.parse(raw);
    if (!rememberRole?.checked) {
      data.role = '';
    } else {
      data.role = systemPromptEl?.value || state.systemPrompt || '';
    }
    data.historyAt = Date.now();
    localStorage.setItem('imchat_v2', JSON.stringify(data));
  } catch {/* ignore */}
}

/* =======================
   Onglets Brief (Hier/Aujourd’hui/Template)
   ======================= */
function wireBriefTabs() {
  const switchEl = $('#periodSwitch');
  if (!switchEl) return;
  const pills = Array.from(switchEl.querySelectorAll('.pill'));
  const pages = {
    yesterday: $('#tab-yesterday'),
    today: $('#tab-today'),
    template: $('#tab-template')
  };

  const activate = (name) => {
    pills.forEach(p => {
      const on = p.dataset.tab === name;
      p.classList.toggle('active', on);
      p.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Object.entries(pages).forEach(([k, el]) => {
      if (!el) return;
      el.classList.toggle('active', k === name);
      el.hidden = k !== name;
    });
  };

  pills.forEach(p => {
    p.addEventListener('click', () => activate(p.dataset.tab));
  });

  // état initial
  activate(pills.find(p => p.classList.contains('active'))?.dataset.tab || 'yesterday');
}

/* =======================
   Init & liaison des events
   ======================= */
function bindStaticEvents() {
  input?.addEventListener('input', () => {
    autoresize();
    if (sendBtn) sendBtn.disabled = !input.value.trim();
    renderTokenLine();
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); }
  });
  sendBtn?.addEventListener('click', onSend);

  roleBtn?.addEventListener('click', openRole);
  closeRole?.addEventListener('click', closeRolePanel);
  overlay?.addEventListener('click', closeRolePanel);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openDialog) { e.preventDefault(); closeFocus(); return; }
    if (e.key === 'Escape' && rolePanel?.classList.contains('open')) closeRolePanel();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openRole(); }
  });
  clearRole?.addEventListener('click', () => {
    if (!systemPromptEl) return;
    systemPromptEl.value = '';
    setSystemPrompt('');
    patchRolePersistenceForRememberFlag();
    updateStatus(); renderTokenLine();
  });

  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      if (!systemPromptEl) return;
      systemPromptEl.value = chip.dataset.text || '';
      rememberRole && (rememberRole.checked = true);
      setSystemPrompt(systemPromptEl.value);
      patchRolePersistenceForRememberFlag();
      updateStatus(); renderTokenLine();
      closeFocus();
    });
  });

  clearBtn?.addEventListener('click', () => {
    if (confirm('Effacer la conversation ?')) {
      thread.innerHTML = '';
      emit('ui:clearRequested');
    }
  });

  exportBtn?.addEventListener('click', () => {
    const snap = snapshot();
    const data = {
      exportedAt: new Date().toISOString(),
      system: snap.systemPrompt || '',
      model: snap.model || '',
      memory: { enabled: !!snap.mem.enabled, summary: snap.mem.summary || '' },
      history: snap.history || []
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = 'chat-export.json'; a.click(); URL.revokeObjectURL(url);
  });

  thread?.addEventListener('scroll', () => { jumpBtn?.classList.toggle('hidden', atBottom()); });
  jumpBtn?.addEventListener('click', () => { thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' }); });

  themeBtn?.addEventListener('click', () => {
    const next = (document.body.dataset.theme === 'light') ? 'dark' : 'light';
    document.body.dataset.theme = next;
    setTheme(next);
    emit('ui:themeChanged', { theme: next });
  });

  // Focus cards triggers
  sectionBtns.forEach(btn => {
    btn.addEventListener('click', (e) => openFocus(btn.dataset.open, btn, e));
  });
  focusShade?.addEventListener('click', closeFocus);
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', closeFocus);
  });

  // Réglages
  systemPromptEl?.addEventListener('input', () => {
    setSystemPrompt(systemPromptEl.value || '');
    patchRolePersistenceForRememberFlag();
    updateStatus();
  });
  rememberRole?.addEventListener('change', () => {
    patchRolePersistenceForRememberFlag();
    updateStatus();
  });
  modelEl?.addEventListener('change', () => setModel(modelEl.value));
  useProxyEl?.addEventListener('change', () => setUseProxy(!!useProxyEl.checked));
  apiKeyEl?.addEventListener('input', () => setApiKey(apiKeyEl.value || ''));
  proxySecretEl?.addEventListener('input', () => setProxySecret(proxySecretEl.value || ''));
}

function onSend() {
  const text = input?.value?.trim();
  if (!text) return;

  injectUIOnce();

  // Append visuel immédiat
  appendMsg('user', text);
  input.value = ''; autoresize();
  showTyping(true); disableComposer(true);

  // Demande d’envoi → chat.js s’occupe du réseau + history
  emit('ui:sendRequested', { text });
}

/* =======================
   Hydratation initiale & abonnements bus
   ======================= */
function hydrateFromCore() {
  // Thème
  document.body.dataset.theme = state.theme || 'dark';

  // Réglages
  if (systemPromptEl) systemPromptEl.value = state.systemPrompt || '';
  if (modelEl) modelEl.value = state.model || 'gpt-4o-mini';
  if (useProxyEl) useProxyEl.checked = !!state.useProxy;
  if (apiKeyEl) apiKeyEl.value = state.apiKey || '';
  if (proxySecretEl) proxySecretEl.value = state.proxySecret || '';

  // Déterminer rememberRole (heuristique: imchat_v2.role présent)
  try {
    const s = JSON.parse(localStorage.getItem('imchat_v2') || '{}');
    if (rememberRole) rememberRole.checked = !!(s.role && String(s.role).trim());
  } catch {/* ignore */}

  // Historique → rendu UI
  if (state.history?.length) {
    for (const m of state.history) appendMsg(m.role === 'user' ? 'user' : 'assistant', m.content);
  }

  injectUIOnce();
  autoresize();
  if (sendBtn) sendBtn.disabled = !input?.value?.trim();
  updateStatus();
  renderTokenLine();
}

/* =======================
   Abonnements bus (core/chat)
   ======================= */
function subscribeBus() {
  // Core → UI
  on('core:loaded', hydrateFromCore);
  on('core:modelChanged', () => updateStatus());
  on('core:memorySummaryChanged', () => { updateStatus(); renderTokenLine(); });
  on('core:themeChanged', ({ theme }) => { document.body.dataset.theme = theme; });

  // Chat → UI (stream)
  on('chat:assistantStart', () => {
    showTyping(true); disableComposer(true);
    createAssistantBubble();
  });
  on('chat:assistantDelta', ({ delta }) => updateAssistantDelta(delta || ''));
  on('chat:assistantDone', ({ text }) => finalizeAssistant(text || ''));
  on('chat:error', ({ message }) => {
    if (!currentAssistant) createAssistantBubble();
    currentAssistant.querySelector('.bubble').textContent = `⚠️ ${message || 'Erreur inconnue'}`;
    showTyping(false); disableComposer(false);
  });

  // Clear demandé par l’UI → reset UI
  on('chat:cleared', () => {
    thread.innerHTML = '';
    appendMsg._meta = { role: null, t: 0 };
    updateStatus(); renderTokenLine();
  });

  // Rôle changé (depuis core/brief/preset)
  on('ui:roleChanged', ({ systemPrompt }) => {
    if (systemPromptEl && typeof systemPrompt === 'string') systemPromptEl.value = systemPrompt;
    updateStatus();
  });
}

/* =======================
   API publique du module
   ======================= */
export function init() {
  bindStaticEvents();
  subscribeBus();
  // si core a déjà été chargé avant ui.init(), on force un hydrate
  hydrateFromCore();
  return true;
}

/* Helpers additionnels exportés sous alias
   (attention: openFlycardFrom/closeFlycard sont déjà exportés ci-dessus) */
export { openFocus as openDialogFocus, closeFocus as closeDialogFocus };
