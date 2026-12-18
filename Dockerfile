FROM node:20-slim
WORKDIR /app

# Prisma uchun OpenSSL kerak
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma
RUN npm ci

COPY . .

ENV NODE_ENV=production
CMD ["npm", "start"]
