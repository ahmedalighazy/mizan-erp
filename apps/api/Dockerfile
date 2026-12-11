FROM node:20-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/package.json apps/web/package.json
COPY tools/eslint-plugin-mizan-boundaries/package.json tools/eslint-plugin-mizan-boundaries/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @mizan/shared run build
RUN pnpm --filter @mizan/api run build

FROM node:20-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /repo /repo
WORKDIR /repo/apps/api
EXPOSE 3000
CMD ["node", "dist/main.js"]
