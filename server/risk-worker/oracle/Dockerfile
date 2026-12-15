FROM node:22-bookworm-slim AS build
WORKDIR /build
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src/ src/
RUN ./node_modules/.bin/tsc --rootDir src --outDir dist && npm prune --omit=dev
FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /build/node_modules ./node_modules
COPY --from=build /build/dist ./dist
COPY package.json oracle/launch.mjs oracle/router.mjs ./
USER node
EXPOSE 8080
ENTRYPOINT ["node","launch.mjs"]
