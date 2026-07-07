# Single build image for both Node services (API + mock passport).
# The API serves the built web app; compose picks the command per service.
FROM node:22-alpine AS build

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

RUN pnpm install --frozen-lockfile
RUN pnpm -r build

ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "apps/api/dist/main.js"]
