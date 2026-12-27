//! TorrentWebPlayer Core Engine
//!
//! Licensed under MIT OR Apache-2.0.
//! Provides zero-relay peer-to-peer BitTorrent piece prioritization,
//! random-access byte-range seeking, subtitle parsing, and WireGuard/SOCKS5
//! kill-switch enforcement across WebAssembly and native targets.

pub mod magnet;
pub mod piece_scheduler;
pub mod subtitle;
pub mod wasm_bridge;
pub mod wireguard_socks;

pub use magnet::{MagnetError, MagnetLink};
pub use piece_scheduler::{PieceScheduler, PieceState, SeekWindow};
pub use subtitle::{SubtitleCue, SubtitleFormat, parse_subtitles};
pub use wireguard_socks::{NetworkGuard, ProxyMode, TunnelStatus, WireGuardConfig, Socks5Config};
