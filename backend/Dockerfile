FROM node:24-alpine

WORKDIR /app

COPY backend/package*.json ./
RUN npm ci

COPY backend/tsconfig.json ./tsconfig.json
COPY backend/src ./src
COPY backend/sql ./sql

RUN npm run build

ENV HOST=0.0.0.0

EXPOSE 5000

CMD ["node", "dist/server.js"]
