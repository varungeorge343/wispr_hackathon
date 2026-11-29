FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY tsconfig.json ./
COPY shared ./shared
COPY engine ./engine
COPY server ./server
USER node
EXPOSE 3000
CMD ["node", "--import", "tsx", "server/index.ts"]
