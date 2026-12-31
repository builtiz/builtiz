# One image runs the API (default), the worker and the video worker (each overrides the command: render.yaml).
# The base is pinned by digest, so a build pulls the same bytes until a pull request changes this line: Dependabot
# offers the newer digest each week (.github/dependabot.yml), and scripts/check-pins.mjs fails a base without one.
# It comes from AWS's public mirror of Docker's official images (same digest, same bytes), not Docker Hub, which
# refused GitHub's runners on 16 Dec.
FROM public.ecr.aws/docker/library/node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /app
RUN corepack enable
COPY . .
# The made-up servers for tests and local demos are removed after the build, so they never reach the image: nothing
# loads them in production. The made-up Bluesky stays, for compose.demo.yml. scripts/self-host-smoke.mjs checks both.
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @builtiz/api... run build \
 && rm packages/analytics/dist/testing.* apps/api/dist/media/storage-stand-in.* \
 && find apps/api/dist -name 'dev-*' ! -name 'dev-bluesky.*' -delete \
 && find packages/connectors/dist/testing -type f ! -name 'bluesky-stand-in.*' -delete

FROM public.ecr.aws/docker/library/node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY packages/analytics/package.json packages/analytics/
COPY packages/connectors/package.json packages/connectors/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/queue/package.json packages/queue/
COPY apps/api/package.json apps/api/
# Install production packages, then remove the package managers and their caches:
# nothing at run time needs npm, yarn, corepack or pnpm, and less in the image is less to patch.
# Sentry's command line tool goes too: it is not open source, and only an uploader nobody here runs loads it. Builtiz
# loads Sentry only where error reports are on, so start it here: a build fails if starting it needs the tool.
RUN corepack enable \
 && pnpm install --prod --frozen-lockfile --filter @builtiz/api... \
 && rm -rf node_modules/.pnpm/sentry@* \
 && find . \( -path '*/node_modules/sentry' -o -path '*/.bin/sentry' \) -prune -exec rm -rf {} + \
 && (cd apps/api && node --input-type=module -e "(await import('@sentry/nestjs')).init({})") \
 && corepack disable \
 && rm -rf /root/.cache /root/.npm \
      /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# FFmpeg, Debian's package, for videos (Register 14 Dec): run as a program of its own by the video worker, never
# loaded into Node. About 400 MB of the image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/packages/analytics/dist packages/analytics/dist
COPY --from=build /app/packages/connectors/dist packages/connectors/dist
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/db/migrations packages/db/migrations
COPY --from=build /app/packages/queue/dist packages/queue/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Supabase's root certificate, public and the same for every Supabase project. DATABASE_CA_FILE points
# here on the hosted copy, so every database connection checks the server against it.
COPY certs certs
# Whoever gets the image gets its licence, and what else is inside (docs/image-licences.md).
COPY LICENSE docs/image-licences.md ./
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
