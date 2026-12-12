FROM node:24-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=3847
ENV DATA_DIR=/app/data

EXPOSE 3847

CMD ["node", "src/server.js"]
