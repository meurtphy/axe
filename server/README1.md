Chat iMessage + GPT

OpenAI proxy (Node/Express) + mini interface web iMessage-like

🎯 Pourquoi ce projet ?

Protéger ta clé OpenAI : le navigateur parle à ton proxy (/api/chat), jamais directement à l’API OpenAI.

Éviter les galères CORS : tu contrôles les origines autorisées.

Streaming propre (SSE) : réponses qui arrivent en temps réel.

Simplicité : un seul service Docker/Node qui sert le proxy + un petit front prêt à l’emploi.

Sécurité en option : secret partagé (SHARED_SECRET) pour refuser les appels non autorisés.

✨ Fonctionnalités

Proxy /api/chat (SSE) pour v1/chat/completions

Endpoints de santé : /api/health, /healthz

Limiteur de débit (rate-limit) & taille de body configurables

CORS par liste d’origines (ex: http://localhost:5173)

UI légère :

Messages style iMessage, thème clair/sombre

Panneau “Réglages” en focus cards (Rôle, Modèle, API/Proxy, Mémoire locale, Presets)

Estimation de tokens ≈ (message + requête)

“Mémoire locale” (résumé client-side) optionnelle

Micro-UI: bouton “descendre en bas”, horodatage intelligent, séparateur de date

🧩 Architecture rapide
client (index.html / app.js) ── POST /api/chat (SSE) ──> proxy (Express) ──> OpenAI API
                              <── data: {delta} ...

🧰 Prérequis

Node.js 18+ (ou Docker)

Une clé OpenAI valide

🚀 Démarrage rapide
Option A — Sans Docker
cd server
cp .env.example .env
# Édite .env et place OPENAI_API_KEY
npm i
npm start
# → http://localhost:3000

Option B — Docker (image unique)
# Build
docker build -t gpt-proxy ./server

# Run
docker run -p 3000:3000 \
  -e OPENAI_API_KEY=sk-xxxxx \
  -e CORS_ORIGIN="http://localhost:5173" \
  --name gpt-proxy --restart unless-stopped gpt-proxy

Option C — docker-compose

Crée un docker-compose.yml (si tu n’en as pas déjà un) :

services:
  gpt-proxy:
    image: gpt-proxy:latest
    build: ./server
    ports:
      - "3000:3000"
    environment:
      OPENAI_API_KEY: ${OPENAI_API_KEY}
      # CORS_ORIGIN: "http://localhost:5173"
      # SHARED_SECRET: "mon-secret"
    restart: unless-stopped


Puis lance :

export OPENAI_API_KEY=sk-xxxxx
docker compose up -d --build

⚙️ Configuration (variables d’environnement)
Variable	Par défaut	Description
OPENAI_API_KEY	—	Obligatoire. Clé OpenAI utilisée par le proxy.
PORT	3000	Port d’écoute du serveur.
CORS_ORIGIN	(vide)	Liste d’origines autorisées, séparées par des virgules. Ex: http://localhost:5173,https://mon-site.com. Vide = autoriser tout (pratique en local).
SHARED_SECRET	(vide)	Si défini, le proxy exige Authorization: Bearer <SHARED_SECRET>.
OPENAI_BASE_URL	https://api.openai.com	Surcharge si tu passes par un proxy/VPC interne.
OPENAI_ORGANIZATION	(vide)	En-tête OpenAI optionnel.
OPENAI_PROJECT	(vide)	En-tête OpenAI optionnel.
BODY_LIMIT	2mb	Taille max JSON.
RL_WINDOW_MS	60000	Fenêtre rate-limit (ms).
RL_MAX	60	Requêtes max / fenêtre / IP.
TIMEOUT_MS	60000	Timeout appel upstream OpenAI.
MODELS_ALLOW	(vide)	Liste blanche de modèles (ex: gpt-4o-mini,gpt-4o). Vide = tous.

Fichier d’exemple : server/.env.example

📡 API du proxy
Health
GET /api/health  →  { ok: true, uptime: <seconds> }
GET /healthz     →  { ok: true }

Chat (SSE)
POST /api/chat
Content-Type: application/json
[Authorization: Bearer <SHARED_SECRET>]  # seulement si SHARED_SECRET est défini


Body

{
  "model": "gpt-4o-mini",
  "messages": [
    { "role": "system", "content": "Tu es un pirate..." },
    { "role": "user",   "content": "Bonjour" }
  ],
  "temperature": 0.7,
  "max_tokens": 512,
  "stream": true
}


Réponse

Si stream: true → SSE (data: {...}\n\n), puis data: [DONE]

Si stream: false → JSON complet d’OpenAI

cURL (SSE)

curl -N -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"Bonjour"}],"stream":true}'


Si SHARED_SECRET est défini côté serveur, ajoute -H "Authorization: Bearer mon-secret".

🧩 Intégration front (extrait)
async function streamChat(messages) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }, // + Authorization si SHARED_SECRET
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, stream: true })
  });
  if (!res.ok || !res.body) throw new Error('Proxy error');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    for (const line of buf.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') return;
      const json = JSON.parse(data);
      const delta = json.choices?.[0]?.delta?.content || '';
      if (delta) appendToUI(delta); // ta fonction d’affichage incrémental
    }
    buf = '';
  }
}

🔒 Bonnes pratiques de sécurité

Ne mets jamais ta clé OpenAI dans le front.

Utilise SHARED_SECRET en prod (et envoie l’en-tête depuis un backend/reverse-proxy si possible).

Règle CORS_ORIGIN à tes domaines exacts.

Place le service derrière Nginx/Traefik (TLS, même origine pour le front et le proxy).

Ajuste RL_MAX et BODY_LIMIT selon ton trafic.

🧪 Dépannage (FAQ)

Je vois 401 Unauthorized

Tu as défini SHARED_SECRET côté serveur → ajoute Authorization: Bearer <secret> côté client.

Ou ta clé OpenAI n’est pas valide / manquante.

ERR_ADDRESS_INVALID sur 0.0.0.0:3000

Ouvre dans le navigateur http://localhost:3000
, pas 0.0.0.0.

CORS bloque mes requêtes

Mets exactement l’origine de ton front dans CORS_ORIGIN (ex: http://localhost:5173).

En dev, laisse vide pour tout autoriser (local).

Le port 3000 est déjà pris

# Container existant
docker rm -f gpt-proxy
# Ou change le port exposé: -p 3001:3000


Mes changements front ne s’affichent pas

Vider le cache du navigateur (Ctrl/Cmd+Shift+R).

Rebuild propre côté Docker :

docker rm -f gpt-proxy || true
docker build -t gpt-proxy ./server
docker run -p 3000:3000 -e OPENAI_API_KEY=sk-xxxxx --name gpt-proxy gpt-proxy


ou

docker compose down
docker compose up -d --build

🗂️ Où modifier le front ?

server/public/index.html : structure de la page, focus cards “Réglages”

server/public/style.css : thème sombre/clair, micro-animations, ligne néon

server/public/app.js : logique chat, SSE, “mémoire locale”, estimation de tokens, presets

🔭 Roadmap courte (v1 → v2)

Fiche “📥 Données (Brief)” pour générer localement un brief du jour (sans LLM)

“Template appris” (LLM ponctuel, puis verrouillé → exécution locale chaque matin)

Plus de presets (fichier presets.json) et recherche par tags