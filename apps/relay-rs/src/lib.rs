//! agents 中转的库入口 —— 让集成测试（`tests/`）能直接装 Router、不必起真进程。
//!
//! 二进制入口见 `src/main.rs`（只做环境变量 → `mt::run`）。

pub mod db;
pub mod mt;
pub mod oidc;
