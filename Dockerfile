FROM node:20-slim
WORKDIR /app

# Prisma uchun OpenSSL kerak
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma
RUN npm ci

COPY . .
# Prisma client build paytida yaratiladi: ishga tushganda qayta yaratilmaydi (256 MB li mashinada xotira tejaladi)
RUN npx prisma generate

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "src/server.js"]
