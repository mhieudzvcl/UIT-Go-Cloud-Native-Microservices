FROM node:20-alpine AS builder

WORKDIR /app
COPY package*.json ./
COPY tsconfig.json ./
RUN npm install
COPY src ./src/
RUN npm run build

FROM node:20-alpine AS production

WORKDIR /app
RUN apk add --no-cache curl
RUN addgroup -g 1001 -S nodejs && adduser -S nodeuser -u 1001
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist

RUN chown -R nodeuser:nodejs /app
USER nodeuser

ENV NODE_ENV=production
EXPOSE 8004

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:8004/health || exit 1

CMD ["node", "dist/server.js"]
