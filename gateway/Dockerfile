FROM node:24-alpine AS builder
WORKDIR /usr/src/app
COPY gateway/package*.json ./
RUN npm ci
COPY gateway/ .
RUN npm run build

FROM node:24-alpine
WORKDIR /usr/src/app
ENV NODE_ENV=production
COPY gateway/package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /usr/src/app/dist ./dist
COPY tasks/ /app/tasks/
USER node
CMD ["node", "dist/server.js"]
