Démarrage rapide
Sans Docker
cd server
cp .env.example .env
# éditez .env et placez OPENAI_API_KEY
npm i
npm start
# → écoute sur http://localhost:3000

Avec Docker
# Build
docker build -t gpt-proxy ./server

# Run
docker run -p 3000:3000 \
  -e OPENAI_API_KEY=sk-xxxxx \
  -e CORS_ORIGIN="http://localhost:5173" \
  --name gpt-proxy --restart unless-stopped gpt-proxy

Avec docker-compose
# Exportez votre clé dans l'environnement de votre shell
export OPENAI_API_KEY=sk-xxxxx
docker compose up -d --build

Intégration avec votre front (fourni précédemment)

Dans votre app.js, cochez “Utiliser un proxy /api/chat” : votre front fera POST sur http://<votre-domaine>:3000/api/chat avec le JSON :

{
  "model": "gpt-4o-mini",
  "messages": [
    { "role": "system", "content": "votre rôle ici" },
    { "role": "user", "content": "Bonjour" }
  ],
  "stream": true
}


Le proxy renverra le flux SSE que votre front lit déjà (les data: {...} successifs + [DONE]).

Astuce sécurité : définissez SHARED_SECRET côté serveur et, côté front, ajoutez l’en-tête Authorization: Bearer <SHARED_SECRET> via votre serveur web (pas depuis le navigateur si possible), ou servez le front derrière le même domaine (reverse proxy Nginx/Traefik) pour éviter d’exposer des secrets.



5) Notes utiles

CORS : si tu ouvres index.html en file://, l’origine est null.
Laisse CORS_ORIGIN vide pour autoriser tout en local, ou sers le front sur http://localhost:<port> et mets exactement cette origine dans CORS_ORIGIN.

Clé API : ne la mets jamais côté front en prod. Le front doit appeler uniquement http://localhost:3000/api/chat.

Port déjà pris : si 3000 est occupé, change PORT dans l’env et la map -p 3001:3000.

Rebuild propre :

docker compose down --rmi all
docker compose up -d --build


Si tu me renvoies la sortie de docker build après ces changements, je vérifie que tout est OK et on branche ton front dans la foulée.