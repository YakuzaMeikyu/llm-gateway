ARG RUST_IMAGE=rust:1.85-bookworm
ARG RUNTIME_IMAGE=debian:bookworm-slim

FROM ${RUST_IMAGE} AS builder
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY .cargo ./.cargo
RUN cargo fetch --locked
COPY src ./src
RUN cargo build --release --locked

FROM ${RUNTIME_IMAGE} AS runtime
WORKDIR /app
COPY --from=builder /src/target/release/llm-gateway /app/llm-gateway
ENV HOST=0.0.0.0 \
    PORT=8081 \
    REDIS_URL=redis://redis:6379 \
    USAGE_STREAM=wechat:llm:usage:events \
    CONFIG_POLL_INTERVAL_MS=2000 \
    UPSTREAM_CONNECT_TIMEOUT_MS=10000 \
    UPSTREAM_TIMEOUT_MS=300000
USER 65532:65532
EXPOSE 8081
CMD ["/app/llm-gateway"]
