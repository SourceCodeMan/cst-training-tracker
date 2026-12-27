FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY scripts ./scripts
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 COOKIE_SECURE=1 DEV_BANNER=1
# Class times and check-in windows use the server's local time. Without this the container runs on UTC.
ENV TZ=America/New_York
VOLUME /data
EXPOSE 3000
CMD ["node", "--no-warnings", "src/server.js"]
