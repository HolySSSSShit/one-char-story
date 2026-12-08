FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=7860 DB_PATH=/tmp/one-char-game/game.sqlite SNAPSHOT_DIR=/mnt/workspace/one-char-game REQUIRE_IMPORT=true
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY public ./public
COPY migrations ./migrations
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:7860/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","src/server.js"]
