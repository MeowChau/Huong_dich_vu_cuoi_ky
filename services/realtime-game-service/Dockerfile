FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node common ./common
COPY --chown=node:node realtime-game-service ./realtime-game-service
USER node
EXPOSE 3000
CMD ["node", "realtime-game-service/main.mjs"]
