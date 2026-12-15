FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY dist ./dist

RUN addgroup -S sandbox && adduser -S sandbox -G sandbox
USER sandbox

EXPOSE 4000
ENV SANDBOX_PORT=4000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health >/dev/null || exit 1

CMD ["node", "dist/sandbox-runner/server.js"]
