# Keep npm and its cache out of the runtime. Both stages use the same glibc.
FROM node:24-bookworm-slim AS javascript
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM python:3.13-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    libasound2 libdbus-1-3 libegl1 libfontconfig1 libgl1 libglib2.0-0 \
    libgomp1 libsm6 libstdc++6 libwayland-client0 libwayland-cursor0 \
    libwayland-egl1 libx11-6 libxext6 libxfixes3 libxi6 libxinerama1 \
    libxkbcommon0 libxrandr2 libxrender1 libxxf86vm1 \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m pip install --no-cache-dir --only-binary=:all: \
    bpy==5.3.1 numpy==2.6.0 zstandard==0.26.0 \
    && python3 -I -B -c 'import bpy, numpy, zstandard; assert bpy.app.version == (5, 3, 1)'

COPY --from=javascript /usr/local/bin/node /usr/local/bin/node
COPY --from=javascript /app/node_modules ./node_modules
COPY package.json ./
COPY shared/baked-package.mjs shared/room-layers.mjs ./shared/
COPY world/layers.mjs ./world/
COPY world/blend-zip/convert.py world/blend-zip/render.py \
    world/blend-zip/pack.mjs world/blend-zip/pick.mjs ./world/blend-zip/
RUN node --input-type=module -e "import './world/blend-zip/pack.mjs'"
