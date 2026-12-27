#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

use crate::magnet::MagnetLink;
use crate::piece_scheduler::PieceScheduler;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn parse_magnet_json(uri: &str) -> Result<String, String> {
    let parsed = MagnetLink::parse(uri).map_err(|err| err.to_string())?;
    serde_json::to_string(&parsed).map_err(|err| err.to_string())
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn compute_seek_window_json(
    total_bytes: f64,
    piece_length_bytes: f64,
    seek_byte_offset: f64,
    lookahead: usize,
) -> Result<String, String> {
    let mut scheduler = PieceScheduler::new(total_bytes as u64, piece_length_bytes as u64, lookahead);
    let window = scheduler.seek_to_byte(seek_byte_offset as u64);
    serde_json::to_string(&window).map_err(|err| err.to_string())
}
