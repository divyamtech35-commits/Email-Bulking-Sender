FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY functions/package*.json ./functions/
RUN npm ci --prefix functions --omit=dev
COPY functions ./functions
COPY --from=build /app/dist ./dist
ENV HOST=0.0.0.0
ENV PORT=8080
ENV EXTERNAL_WORKER=true
CMD ["node", "functions/server.mjs"]
