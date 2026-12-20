FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node common ./common
COPY --chown=node:node learning-progress-service ./learning-progress-service
USER node
EXPOSE 3000
CMD ["node", "learning-progress-service/main.mjs"]
