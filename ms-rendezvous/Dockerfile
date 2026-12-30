
FROM node:20-alpine

RUN npm install -g npm@11.21.3

RUN apk add --no-cache python3 make g++

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./

RUN npm ci --omit=dev

COPY . .

EXPOSE 50052

CMD ["node", "server.js"]
