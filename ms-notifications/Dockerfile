
FROM node:20-alpine

RUN npm install -g npm@11.21.3

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./

RUN npm ci --omit=dev

COPY . .

EXPOSE 50053

CMD ["node", "server.js"]
