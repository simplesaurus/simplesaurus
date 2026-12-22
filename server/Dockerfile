# Simplesaurus Server in one container. Build from the repository's top folder:
#   docker build -f server/Dockerfile -t simplesaurus-server .
#   docker run -d --name simplesaurus -p 127.0.0.1:8080:8080 -v simplesaurus-data:/data \
#     -e SIMPLESAURUS_PUBLIC_URL=https://simplesaurus.example.nz simplesaurus-server
#   docker exec simplesaurus simplesaurus-server setup "Organisation" "Your name"

# 1. The server (no web pages: only the Simplesaurus app talks to it).
FROM rust:1-slim AS server
WORKDIR /src
COPY relay relay
COPY server server
# (--locked: the dependencies the lock file names, as tested, or no build.)
RUN cargo build --release --locked --manifest-path server/Cargo.toml

# 2. Just the program.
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
