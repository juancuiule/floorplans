# syntax=docker/dockerfile:1

# Build stage: install deps (pnpm), produce dist/ and dist-server/, then keep
# only the packages the server needs at run time (package.json's dependencies).
# Everything else, the client's and the server's, is in the two bundles.
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
RUN rm -rf node_modules && pnpm install --prod --frozen-lockfile

# Runtime stage: Node, the bundles and the examples (the plan templates).
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    FLOORPLAN_DATA=/app/data
COPY examples ./examples
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/dist ./dist
# Spaces live in /app/data (a named volume in compose) — owned by node.
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist-server/main.mjs"]
