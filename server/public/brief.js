// brief.js — gestion “Brief du jour” + Presets — ES module
import {
  state as coreState,
  on, off, emit,
  setBriefTemplate, setBriefParams, setSystemPrompt
} from './core.js';

/* =======================
   Références DOM (lazy)
   ======================= */
const els = {};
const $ = (s, r = document) => r.querySelector(s);
const qAll = (s, r = document) => Array.from(r.querySelectorAll(s));

function bindEls(){
  // Brief
  els.dlgBrief        = $('#dlg-brief');
  els.briefClockEl    = $('#briefClock');
  els.briefThemeEl    = $('#briefTheme');
  els.briefStateEl    = $('#briefState');

  els.briefTodayList  = $('#briefTodayList');   // optionnel suivant HTML
  els.briefYesterEl   = $('#briefYesterday');

  els.briefTplEl      = $('#briefTemplateText');
  els.briefValidateBt = $('#briefApplyBtn');
  els.briefRefreshBt  = $('#briefRefreshBtn');
  els.briefMsgEl      = $('#briefMsg');
  els.briefPreviewEl  = $('#briefPreview');

  // Params
  els.dlgBriefParam   = $('#dlg-brief-param');
  els.bpUserName      = $('#bpUserName');
  els.bpNotes         = $('#bpNotes');
  els.bpTargetSales   = $('#bpTargetSales');
  els.bpTargetVisits  = $('#bpTargetVisits');
  els.bpExamples      = $('#bpExamples');
  els.bpSuggestBtn    = $('#bpSuggestBtn');
  els.bpTestBtn       = $('#bpTestBtn');
  els.bpMsgEl         = $('#bpMsg');

  // Presets
  els.presetsBody     = $('#dlg-presets .focuscard-body');

  // Outils
  els.yExport         = $('#yExport');
  els.yCopy           = $('#yCopy');
  els.tRefresh        = $('#tRefresh');
}

/* =======================
   Helpers & état
   ======================= */
const fmtTime = (d=new Date()) => d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
const escapeHtml = (s='') => s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
const getByPath = (obj, path) => path.split('.').reduce((o,k)=> (o && (k in o)) ? o[k] : undefined, obj);

let briefClockTimer = null;
const state = () => {
  const st = coreState || {};
  if (!st.briefParams) st.briefParams = { userName:'Alice', notes:'', targets:{sales:180, visits:900}, examples:'' };
  if (!Array.isArray(st.briefTemplate)) st.briefTemplate = [];
  return st;
};

/* =======================
   Données démo locales
   ======================= */
function demoMetricsToday(){
  const key = 'imchat_demo_today';
  const base = JSON.parse(localStorage.getItem(key) || '{}');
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
    localStorage.setItem(key, JSON.stringify(seed));
    return seed;
  }
  base.sales   += Math.random() < 0.45 ? 1 : 0;
  base.orders  += Math.random() < 0.25 ? 1 : 0;
  base.visitors+= Math.random() < 0.7  ? 1 : 0;
  localStorage.setItem(key, JSON.stringify(base));
  return base;
}
function demoMetricsYesterday(){
  return {
    sales: Math.floor(120 + Math.random()*40),
    orders: Math.floor(30 + Math.random()*20),
    visitors: Math.floor(600 + Math.random()*200),
    avg: +(18 + Math.random()*12).toFixed(2),
    signups: Math.floor(3 + Math.random()*7),
    top: ['Pizza 4 fromages','Burger maison','Pad Thaï','Tacos','Sushi mix'][Math.floor(Math.random()*5)]
  };
}

/* =======================
   Dataset & rendu
   ======================= */
function buildBriefDataset(){
  const y = demoMetricsYesterday();
  const t = demoMetricsToday();
  const bp = state().briefParams;
  return {
    userName: bp.userName || '—',
    notes: bp.notes || '',
    yesterday: y,
    today: { ...t, targets:{ sales:Number(bp?.targets?.sales||0), visits:Number(bp?.targets?.visits||0) } }
  };
}

function renderTodayMetrics(d){
  if (!els.briefTodayList) return;
  els.briefTodayList.innerHTML = `
    <li><span>Ventes</span><strong>${d.sales}</strong></li>
    <li><span>Commandes</span><strong>${d.orders}</strong></li>
    <li><span>Visiteurs</span><strong>${d.visitors}</strong></li>
    <li><span>Panier moyen</span><strong>${d.avg} €</strong></li>
    <li><span>Inscriptions</span><strong>${d.signups}</strong></li>
    <li><span>Top produit</span><strong>${escapeHtml(d.top)}</strong></li>
  `;
}
function renderYesterdaySummary(d){
  if (!els.briefYesterEl) return;
  els.briefYesterEl.innerHTML = `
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

/* ===== Template JSON à trous ===== */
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
function setBriefState(stateName, detail=''){
  if (!els.briefStateEl) return;
  let label = 'Gris';
  if (stateName === 'green') label = 'Feu vert';
  else if (stateName === 'orange') label = 'Orange';
  else if (stateName === 'gray') label = 'Gris';
  els.briefStateEl.textContent = label;
  if (els.briefMsgEl){
    els.briefMsgEl.textContent = detail || '';
    if (detail) setTimeout(()=> els.briefMsgEl.textContent='', 4000);
  }
}

/* Rendu “style chat” pour l’aperçu */
function renderBriefPreview(){
  const ds = buildBriefDataset();
  renderYesterdaySummary(ds.yesterday);
  renderTodayMetrics(ds.today);

  const tpl = state().briefTemplate || [];
  const { missing } = validateTemplateAgainst(ds, tpl);
  if (!tpl.length) setBriefState('gray', 'Aucun template validé pour l’instant.');
  else if (missing.length) setBriefState('orange', `Champs manquants: ${missing.slice(0,6).join(', ')}${missing.length>6?'…':''}`);
  else setBriefState('green', 'OK');

  if (els.briefPreviewEl){
    const lines = renderFromTemplate(tpl, ds);
    const html = `
      <div class="msg msg-in">
        <div class="avatar" aria-hidden="true">🤖</div>
        <div class="bubble">${lines.map(escapeHtml).join('<br/>')}</div>
      </div>
    `;
    els.briefPreviewEl.innerHTML = html;
    localStorage.setItem('imchat_brief_last_generated', JSON.stringify({date:new Date().toISOString(), out:lines}));
  }
}

/* =======================
   Accordéon (si présent)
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

    setAccordionState(title, content, false, true);

    title.addEventListener('click', (e)=>{
      e.preventDefault();
      if (e.shiftKey){
        const willOpen = title.getAttribute('aria-expanded') !== 'true';
        setAccordionState(title, content, willOpen);
        return;
      }
      // délégué à l’UI (flycard)
      emit('ui:flycard:open', { block: blk, trigger: title });
    });
  });

  window.addEventListener('resize', () => {
    qAll('#dlg-brief .block-content.open').forEach(c => {
      c.style.maxHeight = c.scrollHeight + 'px';
    });
  }, { passive:true });
}

/* =======================
   Presets (chargement + rendu)
   ======================= */
let PRESETS_CACHE = null;

async function loadPresetsOnce(){
  if (!els.presetsBody) return;
  if (PRESETS_CACHE){ renderPresets(PRESETS_CACHE); return; }
  try{
    const res = await fetch('presets.json', { cache:'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data?.presets)) throw new Error('Format presets invalide');
    PRESETS_CACHE = data.presets;
    renderPresets(PRESETS_CACHE);
  }catch(e){
    els.presetsBody.innerHTML = `
      <div class="muted">Impossible de charger <code>presets.json</code> (${escapeHtml(e.message)}).</div>
      <div><button class="ghost" id="retryPresets">Réessayer</button></div>
    `;
    $('#retryPresets')?.addEventListener('click', loadPresetsOnce);
  }
}
function renderPresets(list){
  if (!els.presetsBody) return;

  els.presetsBody.innerHTML = `
    <div style="display:flex; gap:8px; align-items:center;">
      <input id="presetSearch" placeholder="Rechercher un rôle (nom, tag)..." style="flex:1; padding:8px 10px; border:1px solid #2a2a33; border-radius:10px; background:#0f0f14; color:var(--text);" />
      <button id="clearSearch" class="ghost small">Effacer</button>
    </div>
    <div id="presetList" style="display:grid; gap:10px; margin-top:10px;"></div>
  `;

  const searchEl = $('#presetSearch');
  const clearBtn = $('#clearSearch');
  const listEl   = $('#presetList');

  const draw = (items) => {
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

    qAll('.use-preset', listEl).forEach(btn=>{
      btn.addEventListener('click', (e)=>{
        const id = e.currentTarget.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset) applyPreset(preset);
      });
    });
    qAll('.copy-preset', listEl).forEach(btn=>{
      btn.addEventListener('click', async (e)=>{
        const id = e.currentTarget.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset?.system){
          try{ await navigator.clipboard.writeText(preset.system); e.currentTarget.textContent='Copié ✓'; setTimeout(()=>e.currentTarget.textContent='Copier', 1200); }
          catch{ alert('Copie impossible'); }
        }
      });
    });
    qAll('.section-btn', listEl).forEach(card=>{
      card.addEventListener('click', (e)=>{
        if (e.target.closest('button')) return;
        const id = card.dataset.id;
        const preset = items.find(x=>x.id===id);
        if (preset) applyPreset(preset);
      });
    });
  };

  const doFilter = ()=>{
    const q = (searchEl.value || '').toLowerCase().trim();
    if (!q) return draw(list);
    const filtered = list.filter(p =>
      (p.name||'').toLowerCase().includes(q) ||
      (p.description||'').toLowerCase().includes(q) ||
      (p.tags||[]).some(t => (t||'').toLowerCase().includes(q))
    );
    draw(filtered);
  };

  searchEl.addEventListener('input', doFilter);
  clearBtn.addEventListener('click', ()=>{ searchEl.value=''; doFilter(); });
  draw(list);
}
function applyPreset(preset){
  if (!preset?.system) return;
  const role = String(preset.system || '');
  setSystemPrompt(role);                 // persist/store
  emit('ui:roleChanged', { systemPrompt: role, source: 'preset', preset });
}

/* =======================
   Handlers Brief
   ======================= */
function saveParamsFromUI(){
  const bp = {
    userName: (els.bpUserName?.value || '').trim(),
    notes: (els.bpNotes?.value || '').trim(),
    targets: {
      sales: Number(els.bpTargetSales?.value || 0),
      visits: Number(els.bpTargetVisits?.value || 0),
    },
    examples: (els.bpExamples?.value || '').trim()
  };
  setBriefParams(bp);
}
function onValidateTemplate(){
  try{
    const raw = els.briefTplEl?.value?.trim() || '[]';
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.every(x=>typeof x === 'string')){
      alert('Le template doit être un tableau JSON de chaînes.');
      return;
    }
    setBriefTemplate(arr);
    if (els.briefValidateBt){
      els.briefValidateBt.textContent = 'Enregistré ✓';
      setTimeout(()=> els.briefValidateBt.textContent='Valider ce template', 1200);
    }
    renderBriefPreview();
  }catch(e){ alert('JSON invalide : ' + e.message); }
}
function onRefreshBrief(){
  renderBriefPreview();
  if (els.briefMsgEl){ els.briefMsgEl.textContent = 'Données rafraîchies'; setTimeout(()=> els.briefMsgEl.textContent='', 1200); }
}
function onTestTemplate(){
  try{
    saveParamsFromUI();
    const raw = els.briefTplEl?.value?.trim() || '[]';
    const arr = JSON.parse(raw);
    const ds = buildBriefDataset();
    const { missing } = validateTemplateAgainst(ds, arr);
    if (!arr.length){
      setBriefState('gray', 'Aucun template.');
      els.bpMsgEl && (els.bpMsgEl.textContent = 'Aucun template à tester.');
      return;
    }
    if (missing.length){
      setBriefState('orange', `Champs manquants: ${missing.join(', ')}`);
      els.bpMsgEl && (els.bpMsgEl.textContent = 'Test: des champs manquent (Orange).');
    } else {
      setBriefState('green', 'OK');
      els.bpMsgEl && (els.bpMsgEl.textContent = 'Test OK (Feu vert).');
    }
    setTimeout(()=> els.bpMsgEl && (els.bpMsgEl.textContent=''), 2500);
    setBriefTemplate(arr);
    renderBriefPreview();
  }catch(e){
    els.bpMsgEl && (els.bpMsgEl.textContent = 'Template invalide: ' + e.message);
    setTimeout(()=> els.bpMsgEl && (els.bpMsgEl.textContent=''), 4000);
  }
}

/* Suggestion de template : heuristique locale (simple, fiable) */
async function onSuggestTemplate(){
  saveParamsFromUI();
  const bp = state().briefParams;
  const wantsAvg = /panier|moyen/i.test(bp.examples || '');
  const lines = [
    `Bonjour {userName} 👋`,
    `Hier: ventes {yesterday.sales}, commandes {yesterday.orders}, visiteurs {yesterday.visitors}.`,
    `Aujourd’hui: objectifs {today.targets.sales} ventes, {today.targets.visits} visites.`,
    wantsAvg ? `Panier moyen actuel: {today.avg} €.` : `Top produit: {today.top}.`,
    `Note: {notes}`
  ];
  setBriefTemplate(lines);
  if (els.briefTplEl) els.briefTplEl.value = JSON.stringify(lines, null, 2);
  renderBriefPreview();
  els.bpMsgEl && (els.bpMsgEl.textContent = 'Proposition locale appliquée.');
  setTimeout(()=> els.bpMsgEl && (els.bpMsgEl.textContent=''), 1800);
}

/* Copier / Export “Hier” */
async function onCopyYesterday(){
  try{
    const ds = buildBriefDataset();
    const out = [
      `Hier – ventes ${ds.yesterday.sales}, commandes ${ds.yesterday.orders}, visiteurs ${ds.yesterday.visitors}, panier ${ds.yesterday.avg} €, inscriptions ${ds.yesterday.signups}.`,
      `Top produit: ${ds.yesterday.top}.`
    ].join('\n');
    await navigator.clipboard.writeText(out);
    els.bpMsgEl && (els.bpMsgEl.textContent = 'Copié ✓');
    setTimeout(()=> els.bpMsgEl && (els.bpMsgEl.textContent=''), 1200);
  }catch{ alert('Impossible de copier.'); }
}
function onExportYesterday(){
  const ds = buildBriefDataset();
  const blob = new Blob([JSON.stringify(ds.yesterday, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'yesterday.json'; a.click();
  URL.revokeObjectURL(url);
}

/* =======================
   Init fiche + observer
   ======================= */
function initBriefCard(){
  if (els.briefThemeEl) els.briefThemeEl.textContent = document.body.dataset.theme === 'light' ? 'Clair' : 'Sombre';

  if (els.briefClockEl){
    els.briefClockEl.textContent = fmtTime(new Date());
    if (briefClockTimer) clearInterval(briefClockTimer);
    briefClockTimer = setInterval(()=>{
      els.briefClockEl.textContent = fmtTime(new Date());
      renderTodayMetrics(demoMetricsToday());
    }, 1000);
  }

  // Template text area
  if (els.briefTplEl){
    const tpl = state().briefTemplate;
    if (Array.isArray(tpl) && tpl.length){
      els.briefTplEl.value = JSON.stringify(tpl, null, 2);
    } else {
      els.briefTplEl.value = JSON.stringify([
        "Bonjour {userName} 👋",
        "Hier: ventes {yesterday.sales}, commandes {yesterday.orders}, visiteurs {yesterday.visitors}.",
        "Aujourd’hui: objectifs {today.targets.sales} ventes, {today.targets.visits} visites.",
        "Top produit: {today.top}.",
        "Note: {notes}"
      ], null, 2);
    }
  }

  // Params
  const bp = state().briefParams;
  if (els.bpUserName)    els.bpUserName.value    = bp.userName || 'Alice';
  if (els.bpNotes)       els.bpNotes.value       = bp.notes || '';
  if (els.bpTargetSales) els.bpTargetSales.value = String(bp?.targets?.sales ?? 180);
  if (els.bpTargetVisits)els.bpTargetVisits.value= String(bp?.targets?.visits ?? 900);
  if (els.bpExamples)    els.bpExamples.value    = bp.examples || els.bpExamples.value || '';

  renderBriefPreview();
  setupBriefAccordion();

  // Si la carte Presets est visible dans le DOM, charge la liste
  if (els.presetsBody) loadPresetsOnce();
}

let dlgObserver = null;
function watchDialogVisibility(){
  if (!els.dlgBrief) return;
  if (dlgObserver){ dlgObserver.disconnect(); dlgObserver = null; }

  dlgObserver = new MutationObserver(()=>{
    const isOpen = !els.dlgBrief.hasAttribute('hidden');
    if (isOpen){
      emit('brief:opened');
      initBriefCard();
    } else {
      if (briefClockTimer){ clearInterval(briefClockTimer); briefClockTimer = null; }
      emit('brief:closed');
    }
  });
  dlgObserver.observe(els.dlgBrief, { attributes:true, attributeFilter:['hidden'] });
}

/* =======================
   Events DOM
   ======================= */
function bindDomEvents(){
  // Template
  els.briefValidateBt?.addEventListener('click', onValidateTemplate);
  els.briefRefreshBt?.addEventListener('click', onRefreshBrief);

  // Params
  els.bpUserName?.addEventListener('input', saveParamsFromUI);
  els.bpNotes?.addEventListener('input', saveParamsFromUI);
  els.bpTargetSales?.addEventListener('input', saveParamsFromUI);
  els.bpTargetVisits?.addEventListener('input', saveParamsFromUI);
  els.bpExamples?.addEventListener('input', saveParamsFromUI);

  els.bpTestBtn?.addEventListener('click', onTestTemplate);
  els.bpSuggestBtn?.addEventListener('click', onSuggestTemplate);

  // Outils
  els.yCopy?.addEventListener('click', onCopyYesterday);
  els.yExport?.addEventListener('click', onExportYesterday);
  els.tRefresh?.addEventListener('click', onRefreshBrief);

  // Presets (ouverture via UI)
  on('ui:presets:open', loadPresetsOnce);
  // Si l’UI signale l’ouverture explicite des dialogs
  on('ui:dialogOpened', (ev)=>{
    if (ev?.id === 'dlg-brief')   initBriefCard();
    if (ev?.id === 'dlg-presets') loadPresetsOnce();
  });
  // Thème changé côté UI
  on('ui:themeChanged', ({ theme })=>{
    if (els.briefThemeEl) els.briefThemeEl.textContent = theme === 'light' ? 'Clair' : 'Sombre';
  });
}

/* =======================
   API publique
   ======================= */
export function init(){
  bindEls();
  bindDomEvents();
  watchDialogVisibility();

  // Si déjà ouvert au boot
  if (els.dlgBrief && !els.dlgBrief.hasAttribute('hidden')) initBriefCard();
  // Si la fiche Presets est déjà ouverte
  const dlgPresets = $('#dlg-presets');
  if (dlgPresets && !dlgPresets.hasAttribute('hidden')) loadPresetsOnce();

  return true;
}
