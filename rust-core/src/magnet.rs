use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum MagnetError {
    #[error("URI must start with magnet:?")]
    InvalidScheme,
    #[error("Missing xt=urn:btih infohash parameter")]
    MissingInfoHash,
    #[error("Unsupported or malformed infohash length: {0}")]
    InvalidInfoHash(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MagnetLink {
    pub info_hash: String,
    pub display_name: Option<String>,
    pub trackers: Vec<String>,
    pub exact_length_bytes: Option<u64>,
}

impl MagnetLink {
    /// Parses a BitTorrent magnet URI (BEP-9 / BEP-53) into structured metadata.
    pub fn parse(uri: &str) -> Result<Self, MagnetError> {
        let trimmed = uri.trim();
        let query = trimmed
            .strip_prefix("magnet:?")
            .ok_or(MagnetError::InvalidScheme)?;

        let mut info_hash: Option<String> = None;
        let mut display_name: Option<String> = None;
        let mut trackers = Vec::new();
        let mut exact_length_bytes: Option<u64> = None;

        for pair in query.split('&') {
            let Some((raw_key, raw_val)) = pair.split_once('=') else {
                continue;
            };
            let val = percent_decode(raw_val);
            match raw_key {
                "xt" => {
                    if let Some(hash) = val.strip_prefix("urn:btih:") {
                        let normalized = hash.to_ascii_lowercase();
                        if normalized.len() != 40 && normalized.len() != 32 {
                            return Err(MagnetError::InvalidInfoHash(normalized));
                        }
                        info_hash = Some(normalized);
                    }
                }
                "dn" => display_name = Some(val.replace('+', " ")),
                "tr" => trackers.push(val),
                "xl" => exact_length_bytes = val.parse::<u64>().ok(),
                _ => {}
            }
        }

        let info_hash = info_hash.ok_or(MagnetError::MissingInfoHash)?;
        Ok(Self {
            info_hash,
            display_name,
            trackers,
            exact_length_bytes,
        })
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
