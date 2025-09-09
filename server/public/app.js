/* ====== Helpers ====== */
const $ = (sel, root=document) => root.querySelector(sel);
const fmtTime = (d=new Date()) => d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
const MAX_TURNS = 16;
const REQ_TIMEOUT_MS = 60000;

/* ====== DOM ====== */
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

const statusEl = $('#status');     // NEW
const jumpBtn  = $('#jumpBtn');    // NEW
const themeBtn = $('#themeBtn');   // NEW

/* ====== State ====== */
let history = []; // {role, content}
let lastMsgMeta = { role: null, t: 0 }; // NEW

/* ====== Storage ====== */
const STORAGE = {
  load(){
    try{
      const saved = JSON.parse(localStorage.getItem('imchat_v2')||'{}');
      history = saved.history || [];
      if (saved.role){ systemPromptEl.value = saved.role; rememberRole.checked = true; }
      if (saved.model){ modelEl.value = saved.model; }
      if (typeof saved.useProxy === 'boolean') useProxyEl.checked = saved.useProxy;
      if (saved.apiKey){ apiKeyEl.value = saved.apiKey; }
      if (saved.proxySecret){ proxySecretEl.value = saved.proxySecret; }
      // thème
      const t = localStorage.getItem('imchat_theme') || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
      document.body.dataset.theme = t;
    }catch{}
  },
  save(){
    const payload = {
      history,
      role: rememberRole.checked ? systemPromptEl.value : '',
      model: modelEl.value,
      useProxy: useProxyEl.checked,
      apiKey: apiKeyEl.value,
      proxySecret: proxySecretEl?.value || ''
    };
    localStorage.setItem('imchat_v2', JSON.stringify(payload));
  }
};

/* ====== UI helpers ====== */
function atBottom(){
  return Math.abs(thread.scrollHeight - thread.scrollTop - thread.clientHeight) < 40;
}
function updateStatus(){
  const role = systemPromptEl.value.trim();
  const model = modelEl.value;
  statusEl.textContent = (role ? `Rôle: ${role.slice(0,40)}` : "Rôle: défaut") + ` · ${model}`;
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
  // séparateur journalier si besoin
  ensureDaySeparator(new Date());

  const tpl = role === 'user' ? tplUser : tplAsst;
  const node = tpl.content.firstElementChild.cloneNode(true);

  // texte
  node.querySelector('.bubble').textContent = text;

  // horodatage intelligent + groupement
  const now = Date.now();
  const sameRole = lastMsgMeta.role === role;
  const closeInTime = (now - lastMsgMeta.t) <= 120000; // 2 min
  const compact = sameRole && closeInTime;
  if (compact) node.classList.add('compact');
  if (role === 'assistant' && compact) node.classList.add('continued');

  node.querySelector('time').textContent = compact ? "" : fmtTime();
  lastMsgMeta = { role, t: now };

  const stick = atBottom();
  thread.appendChild(node);
  if (stick) thread.scrollTop = thread.scrollHeight;
  return node;
}

function showTyping(on){ typing.classList.toggle('hidden', !on); }
function autoresize(){ input.style.height='auto'; input.style.height=Math.min(input.scrollHeight,180)+'px'; }
function openRole(){ rolePanel.classList.add('open'); overlay.classList.add('show'); rolePanel.setAttribute('aria-hidden','false'); }
function closeRolePanel(){ rolePanel.classList.remove('open'); overlay.classList.remove('show'); rolePanel.setAttribute('aria-hidden','true'); }
function disableUI(dis){ input.disabled = dis; sendBtn.disabled = dis; }

/* ====== OpenAI (proxy ou direct) ====== */
function withTimeout(promise, ms){
  const ctrl = new AbortController();
  const t = setTimeout(()=>ctrl.abort(), ms);
  return {
    signal: ctrl.signal,
    run: Promise.race([
      promise(ctrl.signal).finally(()=>clearTimeout(t)),
      new Promise((_,rej)=>ctrl.signal.addEventListener('abort', ()=>rej(new Error('Timeout réseau'))))
    ])
  };
}

async function fetchStream(messages, {model, apiKey, useProxy}){
  const url = useProxy ? '/api/chat' : 'https://api.openai.com/v1/chat/completions';
  const headers = {'Content-Type':'application/json'};
  if (useProxy) {
    const secret = proxySecretEl?.value?.trim();
    if (secret) headers['Authorization'] = `Bearer ${secret}`;
  } else {
    if (!apiKey) throw new Error('Ajoute une clé OpenAI ou coche "Utiliser le proxy".');
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  const body = useProxy
    ? JSON.stringify({messages, model, stream:true})
    : JSON.stringify({model, messages, temperature:0.7, stream:true});

  const { signal, run } = withTimeout(async (signal)=> {
    const res = await fetch(url, {method:'POST', headers, body, signal});
    if (!res.ok) {
      if (res.status === 401) throw new Error('401 Unauthorized : Secret proxy ou clé invalide.');
      const txt = await res.text().catch(()=>String(res.status));
      throw new Error(`Requête échouée (${res.status}) ${txt.slice(0,180)}`);
    }
    if (!res.body) throw new Error('Pas de flux de réponse');
    return res.body.getReader();
  }, REQ_TIMEOUT_MS);

  return await run;
}

async function readSSE(reader, onDelta){
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  while(true){
    const {value, done} = await reader.read();
    if (done) break;
    buf += decoder.decode(value, {stream:true});
    const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const line of lines){
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') return;
      try{
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta?.content ?? '';
        if (delta) onDelta(delta);
      }catch{}
    }
  }
}

/* ====== Send flow ====== */
async function send(){
  const text = input.value.trim();
  if (!text) return;

  appendMsg('user', text);
  history.push({role:'user', content:text});
  input.value=''; autoresize(); showTyping(true); disableUI(true);

  // Compose messages: role (system) + recent history
  const msgs = [];
  const systemText = systemPromptEl.value.trim();
  if (systemText) msgs.push({role:'system', content: systemText});

  const recent = history.length > MAX_TURNS ? history.slice(-MAX_TURNS) : history;
  msgs.push(...recent);

  const holder = { text:'' };
  const asst = appendMsg('assistant', '');
  const lastBubble = asst.querySelector('.bubble');

  try{
    const reader = await fetchStream(msgs, {
      model: modelEl.value,
      apiKey: apiKeyEl.value.trim(),
      useProxy: useProxyEl.checked
    });
    await readSSE(reader, (d)=>{
      holder.text += d;
      lastBubble.textContent = holder.text;
      if (atBottom()) thread.scrollTop = thread.scrollHeight;
    });
  }catch(err){
    lastBubble.textContent = `⚠️ ${err.message}`;
  }finally{
    showTyping(false);
    history.push({role:'assistant', content: holder.text});
    STORAGE.save();
    disableUI(false);
  }
}

/* ====== Events ====== */
input.addEventListener('input', ()=>{
  autoresize();
  sendBtn.disabled = !input.value.trim();
});
input.addEventListener('keydown', (e)=>{ if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send(); } });
sendBtn.addEventListener('click', send);

// Sidepanel
roleBtn.addEventListener('click', openRole);
closeRole.addEventListener('click', closeRolePanel);
overlay.addEventListener('click', closeRolePanel);
document.addEventListener('keydown', (e)=>{
  if (e.key === 'Escape' && rolePanel.classList.contains('open')) closeRolePanel();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openRole(); }
});
clearRole.addEventListener('click', ()=>{ systemPromptEl.value=''; STORAGE.save(); });

// Presets
document.querySelectorAll('.chip').forEach(chip=>{
  chip.addEventListener('click', ()=>{
    systemPromptEl.value = chip.dataset.text || '';
    rememberRole.checked = true;
    STORAGE.save(); updateStatus();
  });
});

// Clear/export
clearBtn.addEventListener('click', ()=>{
  if (confirm('Effacer la conversation ?')){
    history = []; thread.innerHTML=''; lastMsgMeta = {role:null,t:0}; STORAGE.save();
  }
});
exportBtn.addEventListener('click', ()=>{
  const data = { exportedAt:new Date().toISOString(), system:systemPromptEl.value.trim(), model:modelEl.value, history };
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href=url; a.download='chat-export.json'; a.click(); URL.revokeObjectURL(url);
});

// Jump-to-bottom visibility + action
thread.addEventListener('scroll', ()=>{ jumpBtn.classList.toggle('hidden', atBottom()); });
jumpBtn.addEventListener('click', ()=>{ thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' }); });

// Statut & thème
systemPromptEl.addEventListener('input', updateStatus);
modelEl.addEventListener('change', updateStatus);
themeBtn.addEventListener('click', ()=>{
  const next = (document.body.dataset.theme === 'light') ? 'dark' : 'light';
  document.body.dataset.theme = next;
  localStorage.setItem('imchat_theme', next);
});

/* ====== Init ====== */
STORAGE.load();
autoresize();
sendBtn.disabled = !input.value?.trim();
if (history.length){
  for (const m of history) appendMsg(m.role === 'user' ? 'user':'assistant', m.content);
}
updateStatus();
