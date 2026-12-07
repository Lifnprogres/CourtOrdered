FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && mkdir -p /app/data && chown -R node:node /app/data
USER node
ENV PORT=3001 DATA_FILE=/app/data/db.json
EXPOSE 3001
CMD ["npm","start"]
