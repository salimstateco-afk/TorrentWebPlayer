use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PieceState {
    Missing,
    Priority,
    Fetching,
    Verified,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeekWindow {
    pub cursor_piece: usize,
    pub lookahead_pieces: usize,
    pub header_pieces: usize,
    pub footer_pieces: usize,
}

/// Schedules BitTorrent pieces for instant playback and random-access seeking.
///
/// Unlike sequential downloaders, `PieceScheduler` prioritizes container headers,
/// moov/cue metadata at the tail of MP4/MKV files, and a sliding lookahead window
/// anchored at any arbitrary seek timestamp.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PieceScheduler {
    pub total_pieces: usize,
    pub piece_length_bytes: u64,
    pub total_bytes: u64,
    pub states: Vec<PieceState>,
    pub cursor_piece: usize,
    pub lookahead: usize,
}

impl PieceScheduler {
    pub fn new(total_bytes: u64, piece_length_bytes: u64, lookahead: usize) -> Self {
        let piece_len = piece_length_bytes.max(16 * 1024);
        let total_pieces = ((total_bytes + piece_len - 1) / piece_len).max(1) as usize;
        let mut states = vec![PieceState::Missing; total_pieces];

        // Prioritize first 2 pieces (container header) and last piece (MP4 moov / MKV cues)
        for idx in 0..2.min(total_pieces) {
            states[idx] = PieceState::Priority;
        }
        if total_pieces > 2 {
            states[total_pieces - 1] = PieceState::Priority;
        }

        Self {
            total_pieces,
            piece_length_bytes: piece_len,
            total_bytes,
            states,
            cursor_piece: 0,
            lookahead: lookahead.max(4),
        }
    }

    /// Jumps immediately to the piece corresponding to `byte_offset` and reprioritizes
    /// the surrounding playback window without waiting for earlier pieces.
    pub fn seek_to_byte(&mut self, byte_offset: u64) -> SeekWindow {
        let clamped = byte_offset.min(self.total_bytes.saturating_sub(1));
        let target_piece = ((clamped / self.piece_length_bytes) as usize).min(self.total_pieces - 1);
        self.cursor_piece = target_piece;

        for state in &mut self.states {
            if *state == PieceState::Priority {
                *state = PieceState::Missing;
            }
        }

        let end = (target_piece + self.lookahead).min(self.total_pieces);
        for idx in target_piece..end {
            if self.states[idx] == PieceState::Missing {
                self.states[idx] = PieceState::Priority;
            }
        }

        SeekWindow {
            cursor_piece: target_piece,
            lookahead_pieces: end.saturating_sub(target_piece),
            header_pieces: 2.min(self.total_pieces),
            footer_pieces: usize::from(self.total_pieces > 2),
        }
    }

    /// Selects the next piece index to request from the peer swarm.
    pub fn next_piece_to_request(&self) -> Option<usize> {
        let end = (self.cursor_piece + self.lookahead).min(self.total_pieces);
        for idx in self.cursor_piece..end {
            if matches!(self.states[idx], PieceState::Priority | PieceState::Missing) {
                return Some(idx);
            }
        }
        self.states
            .iter()
            .position(|state| *state == PieceState::Priority)
            .or_else(|| self.states.iter().position(|state| *state == PieceState::Missing))
    }

    pub fn mark_verified(&mut self, piece_index: usize) {
        if let Some(slot) = self.states.get_mut(piece_index) {
            *slot = PieceState::Verified;
        }
    }

    pub fn completion_ratio(&self) -> f64 {
        let verified = self
            .states
            .iter()
            .filter(|state| **state == PieceState::Verified)
            .count();
        verified as f64 / self.total_pieces as f64
    }
}
