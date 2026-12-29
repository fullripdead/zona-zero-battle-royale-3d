# Zona Zero: Battle Royale 3D - imagem de producao (Railway, Docker, etc.)
FROM node:22-slim AS build
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm install --legacy-peer-deps --include=dev
COPY . .
RUN npm run desktop:build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
EXPOSE 3000
CMD ["node", "dist-server/server.cjs"]
