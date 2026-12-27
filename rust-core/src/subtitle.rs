use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SubtitleFormat {
    Srt,
    Vtt,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SubtitleCue {
    pub start_secs: f64,
    pub end_secs: f64,
    pub text: String,
}

pub fn parse_subtitles(raw: &str) -> Vec<SubtitleCue> {
    let normalized = raw.replace("\r\n", "\n");
    let mut cues = Vec::new();

    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        if lines.is_empty() || lines[0].starts_with("WEBVTT") {
            continue;
        }
        let Some(time_idx) = lines.iter().position(|line| line.contains("-->")) else {
            continue;
        };
        let Some((start_raw, end_raw)) = lines[time_idx].split_once("-->") else {
            continue;
        };
        let (Some(start_secs), Some(end_secs)) = (
            parse_timestamp(start_raw.trim()),
            parse_timestamp(end_raw.split_whitespace().next().unwrap_or("")),
        ) else {
            continue;
        };

        let text = lines[time_idx + 1..].join("\n");
        if !text.is_empty() {
            cues.push(SubtitleCue {
                start_secs,
                end_secs,
                text,
            });
        }
    }
    cues
}

fn parse_timestamp(ts: &str) -> Option<f64> {
    let clean = ts.replace(',', ".");
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.as_slice() {
        [mm, ss] => {
            let m = mm.parse::<f64>().ok()?;
            let s = ss.parse::<f64>().ok()?;
            Some(m * 60.0 + s)
        }
        [hh, mm, ss] => {
            let h = hh.parse::<f64>().ok()?;
            let m = mm.parse::<f64>().ok()?;
            let s = ss.parse::<f64>().ok()?;
            Some(h * 3600.0 + m * 60.0 + s)
        }
        _ => None,
    }
}
