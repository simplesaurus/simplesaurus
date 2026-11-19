# Simplesaurus Server in one container. Build from the repository's top folder:
#   docker build -f server/Dockerfile -t simplesaurus-server .
#   docker run -d --name simplesaurus -p 8080:8080 -v simplesaurus-data:/data \
#     -e SIMPLESAURUS_PUBLIC_URL=https://simplesaurus.example.nz simplesaurus-server
#   docker exec simplesaurus simplesaurus-server add-member "Your name" --data /data

# 1. The web app (the page guests see).
FROM node:24-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx vite build

# 2. The server, with the web app built in.
FROM rust:1-slim AS server
WORKDIR /src
COPY relay relay
COPY server server
COPY --from=web /src/dist dist
RUN cargo build --release --manifest-path server/Cargo.toml

# 3. Just the program.
FROM debian:stable-slim
# git serves members' library backups (git http-backend).
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
COPY --from=server /src/server/target/release/simplesaurus-server /usr/local/bin/simplesaurus-server
ENV SIMPLESAURUS_DATA=/data SIMPLESAURUS_LISTEN=0.0.0.0:8080
# The data folder belongs to the user the server runs as (not root).
RUN mkdir /data && chown 1000:1000 /data
VOLUME /data
EXPOSE 8080
USER 1000
CMD ["simplesaurus-server", "serve"]
