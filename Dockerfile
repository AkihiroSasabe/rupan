# ローカル開発と同じRustのバージョンで、バックエンドをビルドする。
FROM rust:1.98.0-bookworm AS builder

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        clang cmake libclang-dev libopencv-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY Cargo.toml Cargo.lock ./
COPY backend ./backend

# OpenCVとの組み合わせをテストし、並列コンパイル数を抑えてメモリ消費を減らす。
RUN cargo test --locked --release --workspace --jobs 2 \
    && cargo build --locked --release -p pose_server --jobs 2

# コンパイラーやソースコードを含めず、実行に必要なものだけを配置する。
FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates libopencv-calib3d406 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/pose_server /usr/local/bin/pose_server

# 管理者権限を持たないユーザーで実行する。
USER 10001:10001

# コンテナの外からの接続を受け付ける。Cloud RunはPORTを上書きできる。
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080

CMD ["/usr/local/bin/pose_server"]
