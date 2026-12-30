FROM node:20-bookworm-slim

# System tools needed for native npm addons (sqlite3), yt-dlp (python3), and ffmpeg
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    make \
    g++ \
    ffmpeg \
    curl \
    ca-certificates \
  && ln -sf /usr/bin/python3 /usr/bin/python \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund --omit=optional \
  && npm rebuild sqlite3 --build-from-source

COPY . .

ENV NODE_ENV=production
ENV CLOUD_MODE=true
ENV PORT=3001

EXPOSE 3001

CMD ["node", "--max-old-space-size=400", "index.js"]
