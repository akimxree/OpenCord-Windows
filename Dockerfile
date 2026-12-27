# Multi-stage Linux image for the OpenCord Axum backend.
# Build with: docker build -t opencord-server:local .
FROM rust:1.99-bookworm AS builder
WORKDIR /app
COPY server ./server
WORKDIR /app/server
RUN cargo build --release --locked --bin opencord-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin opencord \
    && mkdir -p /var/lib/opencord/storage/git \
    && chown -R opencord:opencord /var/lib/opencord
COPY --from=builder /app/server/target/release/opencord-server /usr/local/bin/opencord-server
USER opencord:opencord
ENV OPENCORD_HOST=0.0.0.0 \
    OPENCORD_PORT=3000 \
    OPENCORD_STORAGE_DIR=/var/lib/opencord/storage
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl --fail --silent http://127.0.0.1:3000/health/ready || exit 1
ENTRYPOINT ["/usr/local/bin/opencord-server"]
