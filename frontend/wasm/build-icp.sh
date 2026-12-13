#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
cargo build --manifest-path frontend/wasm/icp/Cargo.toml --target wasm32-unknown-unknown --release
cp frontend/wasm/icp/target/wasm32-unknown-unknown/release/rupan_icp.wasm frontend/src/features/annotation/icp.wasm
