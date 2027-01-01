FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build

FROM node:24-alpine
ENV NODE_ENV=production PORT=3001 HOST=0.0.0.0 MEDIA_DIR=/media
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY scripts ./scripts
# The server checks saved curricula with the same code as the browser.
COPY src/types ./src/types
COPY --from=build /app/dist ./dist
# New named volumes take their ownership from these folders.
RUN mkdir /data /backups && chown node:node /data /backups
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:3001/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "server/index.js"]
