FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV DB_PATH=/data/ndr.db
EXPOSE 3000
CMD ["npm", "start"]
