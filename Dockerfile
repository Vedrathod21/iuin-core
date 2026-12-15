FROM node:22-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY tsconfig.json server.ts worker.ts ./
COPY src/ ./src/
COPY sdk/ ./sdk/
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    DEFAULT_APP_PORT=3000 \
    IUIN_DB_PATH=/app/data/iuin.sqlite

WORKDIR /app
COPY package*.json ./
RUN (if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi) && addgroup -S appgroup && adduser -S -u 10001 -G appgroup appuser
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/sdk ./sdk
COPY database/ ./database/
RUN mkdir -p /app/data && chown -R appuser:appgroup /app

USER 10001:10001
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
