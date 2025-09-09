# Image Node minimale
FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

# Copie seulement les manifests d'abord (cache Docker)
COPY package*.json ./

# Installe deps prod (pas besoin de lock)
RUN npm install --omit=dev

# Copie le reste du code
COPY . .

# Sécurité: utilisateur non-root
RUN addgroup -S nodegrp && adduser -S nodeusr -G nodegrp
USER nodeusr

EXPOSE 3000
CMD ["node", "index.js"]
