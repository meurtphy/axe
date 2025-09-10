# Image légère et moderne
FROM node:20-alpine

# Variables par défaut (surchargées par docker-compose/.env)
ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# Installe uniquement les deps nécessaires en prod
COPY package*.json ./
RUN npm install --omit=dev

# Ajoute le code applicatif
COPY . .

# Utilisateur non-root
RUN addgroup -S nodegrp && adduser -S nodeusr -G nodegrp \
  && chown -R nodeusr:nodegrp /app
USER nodeusr

EXPOSE 3000

# Lancement serveur
CMD ["node", "index.js"]
