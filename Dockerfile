FROM oven/bun:1-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY . .

ENV PORT=7860 \
    HOST=0.0.0.0 \
    WABOT_PRIORITY=10 \
    WABOT_DEVICE_ID=hf-standby \
    WABOT_DEVICE_NAME=HF-Spaces-Standby \
    AUTO_UPDATE=false

EXPOSE 7860

CMD ["bun", "run", "src/standby.ts"]
