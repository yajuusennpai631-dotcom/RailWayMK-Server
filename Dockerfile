FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install && npm install --global @railway/cli
COPY . .
RUN npm run build
ENV NODE_ENV=production
CMD ["npm", "run", "start"]
