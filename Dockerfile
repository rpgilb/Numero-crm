# Production image.
#   docker build -t numero-pm .
#   docker run -p 3000:3000 --env-file .env.production numero-pm
FROM node:22-alpine
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN DEV_LOGIN=false npm run build && npm prune --omit=dev --no-audit || true
ENV NODE_ENV=production PORT=3000
RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
# Migrations run on every start; they only apply what's new.
CMD ["sh", "-c", "npx tsx scripts/migrate.ts && npx next start -p ${PORT}"]
