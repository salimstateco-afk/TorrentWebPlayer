<div align="center">

<img src="public/icon.svg" alt="TorrentWebPlayer Icon" width="128" height="128" />

# TorrentWebPlayer

**Free, Open-Source BitTorrent Instant Media Streamer & Direct File Reader**

Stream movies, TV series, music, podcasts, audiobooks, PDFs, images, and software directly from the BitTorrent network in your browser — with **no installation required**, instant random-access seeking, customizable multi-language subtitles, Dolby/DTS audio selection, and WireGuard/SOCKS5 Kill Switch privacy.

[![License: MIT OR Apache-2.0](https://img.shields.io/badge/License-MIT%20OR%20Apache--2.0-amber.svg)](#license)
[![Core: Rust](https://img.shields.io/badge/Core-Rust%202021%20%2F%20WASM-orange.svg)](#rust-core--cross-platform-compilation)
[![Frontend: React 19 + TypeScript](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%208-blue.svg)](#architecture)
[![Privacy: Zero Telemetry](https://img.shields.io/badge/Privacy-Zero%20Telemetry%20%2F%20No%20Accounts-emerald.svg)](#privacy-wireguard--socks5-kill-switch)

**Developed by Slimani Salim**

</div>

---

## Table of Contents

1. [Overview](#overview)
2. [Core Philosophy](#core-philosophy)
3. [Complete Feature List](#complete-feature-list)
4. [Supported Torrent Indexers & Sources](#supported-torrent-indexers--sources)
5. [High-Performance P2P Streaming Engine](#high-performance-p2p-streaming-engine)
6. [Architecture & Directory Structure](#architecture--directory-structure)
7. [Installation & Setup Guide](#installation--setup-guide)
   - [Prerequisites](#prerequisites)
   - [1. Clone the Repository](#1-clone-the-repository)
   - [2. Configure Environment Variables](#2-configure-environment-variables)
   - [3. Install Dependencies](#3-install-dependencies)
   - [4. Run in Development Mode](#4-run-in-development-mode)
   - [5. Build & Run for Production](#5-build--run-for-production)
   - [6. Type-Checking & Linting](#6-type-checking--linting)
8. [Rust Core & Cross-Platform Compilation](#rust-core--cross-platform-compilation)
   - [Web (WebAssembly — Zero Install)](#web-webassembly--zero-install)
   - [Windows 10 & 11](#windows-10--11)
   - [macOS (Apple Silicon & Intel)](#macos-apple-silicon--intel)
   - [Linux (Desktop & Wayland)](#linux-desktop--wayland)
   - [Android (arm64-v8a)](#android-arm64-v8a)
   - [iOS (arm64)](#ios-arm64)
9. [Complete Usage Guide](#complete-usage-guide)
   - [Discover & Search](#discover--search)
   - [Opening Magnet Links & Local `.torrent` Files](#opening-magnet-links--local-torrent-files)
   - [Direct File Reading (All File Types)](#direct-file-reading-all-file-types)
   - [Fullscreen Player & Keyboard Shortcuts](#fullscreen-player--keyboard-shortcuts)
   - [Subtitles: Online Search, Appearance & Synchronization](#subtitles-online-search-appearance--synchronization)
   - [Download Queue & `.torrent` Export](#download-queue--torrent-export)
10. [Privacy, WireGuard & SOCKS5 Kill Switch](#privacy-wireguard--socks5-kill-switch)
11. [Backend REST & HTTP 206 Streaming API Reference](#backend-rest--http-206-streaming-api-reference)
12. [Troubleshooting & Codec Notes](#troubleshooting--codec-compatibility-notes)
13. [Contributing](#contributing)
14. [License & Legal Notice](#license--legal-notice)
15. [Author & Attribution](#author--attribution)

---

## Overview

**TorrentWebPlayer** transforms BitTorrent swarms into a modern, Netflix-like instant streaming and direct file-inspection workspace. Instead of waiting for a 1–5 GB torrent to finish downloading before opening it, TorrentWebPlayer prioritizes the exact byte ranges requested by your browser's media decoder or file viewer, verifies every downloaded piece with SHA-1 in memory, and delivers it over standard HTTP `206 Partial Content` streams.

It combines:
- A **real Node.js / Express BitTorrent P2P backend** (`server.ts`, `server/p2pEngine.ts`, `server/indexers.ts`) implementing DHT, UDP/HTTP trackers, `ut_metadata`, `ut_pex`, BEP-6 Fast Extension, pipelined block scheduling, Endgame hedging, and HTTP `206` byte-range streaming.
- A **React 19 + TypeScript + Tailwind CSS v4 web interface** featuring dark cinema aesthetics, multi-indexer discovery, an immersive edge-to-edge fullscreen player, live piece-window visualization, direct multi-file preview, and full subtitle styling and synchronization controls.
- A **cross-platform Rust Core crate** (`rust-core/`) designed for WebAssembly (`wasm32-unknown-unknown`) zero-install web execution as well as native compilation on **Windows 10/11, macOS, Linux, Android, and iOS**.

---

## Core Philosophy

| Principle | Description |
|---|---|
| **Zero Accounts** | No registration, sign-in, subscription, or paywall required. |
| **Zero Ads & Trackers** | Completely free of advertisements, analytics, and telemetry beacons. |
| **Direct P2P Streaming** | Connects directly to BitTorrent peers, DHT nodes, and trackers without third-party media relay servers. |
| **Instant Playback & Seeking** | Jump to any minute of a movie immediately — even if that portion has not been downloaded yet. |
| **Open Source** | Dual-licensed under **MIT OR Apache-2.0** for maximum freedom and auditability. |
| **Privacy-First** | Built-in WireGuard tunnel and SOCKS5 proxy configuration with an active Kill Switch guard. |

---

## Complete Feature List

### Playback & Streaming
- **Instant Torrent Playback**: Starts streaming movies, TV series, music, podcasts, and audiobooks within seconds without waiting for 100% completion.
- **Random-Access Byte-Range Seeking**: Scrub to `25%`, `50%`, `75%`, or any exact timestamp; the piece scheduler immediately redirects swarm bandwidth to the new cursor.
- **Visual Piece Window**: Real-time 64-slot interactive piece map displaying **Verified**, **Seek Priority**, **Fetching**, and **Pending** pieces — click any slot to jump directly to it.
- **Playback Speed Control**: Smooth variable speed selector (`0.5x`, `0.75x`, `1x`, `1.25x`, `1.5x`, `2x`).
- **Audio Decoder Profiles**: Selectable surround/lossless track profiles including **Dolby Digital Plus 5.1**, **DTS-HD Master Audio**, **FLAC 24-bit**, and **AAC Stereo**.
- **Auto-Recovery on Transient Stalls**: Automatic stream retry preserving the last played timestamp, plus one-click copy of the direct P2P stream URL for external players (**VLC / MPV**).
- **Immersive Edge-to-Edge Fullscreen Mode**: True full-viewport playback with auto-hiding top/bottom HUD overlays, live speed & peer stats, buffering spinner, double-click toggle, and keyboard shortcuts.
- **Persistent Mini Player Bar**: Keep listening or tracking stream progress while browsing Discover, Queue, Privacy, or Rust Core tabs.

### Direct File Reader (Multi-Format, Zero Full Download)
- **Video**: `.mp4`, `.m4v`, `.webm`, `.ogv`, `.mkv`, `.avi`, `.mov` (native browser decode for MP4/WebM/OGV; direct VLC/MPV handoff or download for MKV/AVI/AC-3).
- **Audio**: `.mp3`, `.flac`, `.ogg`, `.opus`, `.wav`, `.aac`, `.m4a`, `.m4b`.
- **Documents**: Inline **PDF** viewer via `/api/p2p/read` and `/api/read-file`.
- **Text & Code**: Direct reader for `.txt`, `.md`, `.nfo`, `.json`, `.xml`, `.csv`, `.srt`, `.vtt`, `.log`, `.rs`, `.ts`, `.toml`, `.yml`, `.yaml`.
- **Images**: Direct preview for `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.svg`.
- **Archives, ISOs & Binary Payloads**: Inspect the first **2 KB header bytes in Hex + ASCII view** directly from the swarm, export `.torrent`, or download directly.

### Subtitles & Typography Suite
- **Quick `CC` Popover Menu**: Accessible directly inside the player transport bar in both normal and fullscreen modes.
- **Automatic Embedded Torrent Subtitles**: Detects, fetches, and parses `.srt` and `.vtt` files bundled inside active torrents automatically.
- **Live Online Subtitle Search**: Integrated multi-language search via OpenSubtitles REST (`All Languages`, **Arabic / العربية**, **English**, **French**, **Spanish**, **German**, **Turkish**) with automatic gzip decompression.
- **Smart Arabic & RTL Handling**: Automatic **Windows-1256 → UTF-8** fallback decoding for Arabic subtitles, SSA/ASS formatting-tag stripping (`{...}`), and `dir="auto"` rendering.
- **Local Upload**: Drag or pick any local `.srt` or `.vtt` file.
- **Full Appearance Controls** (persisted in `localStorage` under `twp_subtitle_style_v1`):
  - **Font Size**: 7 presets from `14px` to `36px`.
  - **Font Family (Police)**: `Cairo (Arabic/Modern)`, `Sans Serif`, `Cinema Serif`, `Monospace`, and `Display Bold`.
  - **Bold Toggle (`B`)**: Crisp emphasis for high-contrast readability.
  - **Text Color**: 7 swatches (`White`, `Yellow`, `Cyan`, `Green`, `Amber`, `Pink`, `Black`).
  - **Background Style & Opacity**: `None`, `Black`, `Navy`, `Amber`, or `Light` with `40%`, `65%`, `85%`, or `100%` opacity and automatic drop shadow when transparent.
- **Precision Synchronization (Audio vs Text)**:
  - Quick buttons: `-2s`, `-0.5s`, `-0.1s`, `Reset`, `+0.1s`, `+0.5s`, `+2s`.
  - Continuous slider from `-15.0s` to `+15.0s` (button nudges up to `±30.0s`).

### Search, Queue & Tooling
- **Multi-Indexer Federated Search**: Queries up to 10 built-in providers concurrently, deduplicates by infoHash, interleaves results, and caches responses for 60 seconds for instant filtering.
- **Custom Torznab / RSS Feed Support**: Add and remove your own RSS or Torznab feeds (persisted in `localStorage`).
- **Background Download Queue**: Queue multiple items, pause/resume, switch active stream, monitor real-time download/upload speeds, peer counts, and completion percentages, or remove and clean up P2P sessions.
- **`.torrent` File Parser & Exporter**: Upload any local `.torrent` file (parsed with Bencode) or synthesize/download standards-compliant `.torrent` files directly from any release.

---

## Supported Torrent Indexers & Sources

All providers can be individually toggled on/off from **Discover & Search**:

| Provider ID | Name | Content Focus | Type |
|---|---|---|---|
| `yts-movies` | **YTS** | Popular HD/4K MP4 movies (`720p`, `1080p`, `2160p`) with posters & healthy-swarm ranking | Torznab / JSON API |
| `eztv-series` | **EZTV** | TV series, latest episodes, HDTV/WEB-DL season packs | API |
| `torrents-csv` | **Torrents-CSV** | Open-source index covering movies, series, FLAC/MP3 music & software | JSON Search API |
| `solidtorrents` | **SolidTorrents / Bitsearch** | Multi-category swarm aggregator (movies, series, albums, lossless audio) | JSON API |
| `nyaa-rss` | **Nyaa** | Anime movies, episodic series, and lossless OST soundtracks | RSS Feed |
| `archive-movies` | **Internet Archive · Video** | Public-domain films, documentaries, Blender open movies | Archive.org API |
| `archive-audio` | **Internet Archive · Music & Audio** | Live concerts, lossless FLAC music, podcasts | Archive.org API |
| `librivox` | **LibriVox · Audiobooks** | Unabridged public-domain audiobooks (MP3/M4B) | Archive.org API |
| `archive-texts` | **Open Texts & Docs** | Readable PDFs, books, manuals, plain-text archives | Archive.org API |
| `opensource-isos` | **Linux & Open-Source ISOs** | Linux distributions, open software packages, checksums | Archive.org API |
| *Custom* | **User RSS / Torznab Feeds** | Any compatible custom RSS/Torznab endpoint | Custom XML/RSS |

> **Smart YTS Swarm Selection**: The `yts-movies` indexer prioritizes swarm health first (`>= 60` seeds tier before `< 20` seeds), then prefers lighter `720p` MP4 (~1 GB) over heavier `1080p` releases for rapid startup and smooth seeking.

---

## High-Performance P2P Streaming Engine

The live engine in `server/p2pEngine.ts` is tuned specifically for low-latency, high-throughput sequential video/audio streaming rather than slow rarest-first bulk downloading:

- **BEP-6 Fast Extension (`fast: true`)**: Unlocks modern seeders advertising `HAVE_ALL` bitfields, drastically increasing usable unchoked seeders.
- **`TCP_NODELAY` Enabled**: Calls `socket.setNoDelay(true)` on every peer connection to eliminate Nagle buffering delays on 16 KB block requests.
- **Keep-Alive & Long Idle Timeouts**: `wire.setKeepAlive(true)` and `90s` post-handshake socket timeout prevent healthy seeders from being dropped between seeks.
- **Adaptive Per-Peer Pipelining**: Scales concurrent 16 KB block requests dynamically based on peer reliability (`10` initial → `24` after 12 blocks → up to **`48` in-flight blocks** per fast zero-error seeder).
- **Event-Driven Block Dispatch**: Wakes up the block scheduler immediately on every incoming block, error, or timeout rather than polling on fixed sleeps.
- **Endgame Hedging**: Duplicates slow in-flight block requests onto alternate fast peers (`1000ms` normal hedge, `550ms` Endgame when `<= 28` blocks remain) so a single slow peer never stalls a piece.
- **10-Piece Sliding Lookahead Buffer**: Pre-warms the primary playable media's starting piece immediately upon metadata arrival and continuously prefetches ahead along the active seek cursor (`LOOKAHEAD_PIECES = 10`, LRU cache of `128` verified pieces).
- **Dual-Wave Discovery & 14 Public Trackers**:
  - Instant metadata fast-path via provided `.torrent` URL or `https://itorrents.org/torrent/<HASH>.torrent`, falling back seamlessly to `ut_metadata`.
  - Mainline **DHT** lookup with a second discovery wave after 3.5 seconds when routing tables warm up.
  - **14 UDP/HTTP Trackers** + **`ut_pex`** peer exchange.
  - Automatic choked-peer rotation (`MAX_CONCURRENT_PEERS = 110`) and **swarm replenishment** every 6 seconds if active peers drop below 16.
- **Hybrid WebSeed Byte-Range Fallback**: Automatically verifies and falls back to HTTP WebSeeds (`url-list` / `ws=` magnet parameters) when swarm candidates are unavailable.
- **SHA-1 Piece Verification**: Every completed piece is SHA-1 checked against the torrent's `pieces` dictionary before being cached or served.
- **Optimized HTTP `206` Chunking**: Open-ended `Range: bytes=start-` requests return up to **3 MB** chunks to minimize HTTP round-trips while keeping scrubbing responsive.

---

## Architecture & Directory Structure

```text
.
├── public/
│   └── icon.svg                  # Scalable vector TorrentWebPlayer app icon (favicon, UI, README)
├── rust-core/                    # Cross-platform Rust crate (MIT OR Apache-2.0)
│   ├── Cargo.toml                # Crate manifest (cdylib + rlib, WASM & native targets)
│   └── src/
│       ├── lib.rs                # Crate root and public module exports
│       ├── magnet.rs             # Magnet URI parser & infohash validation
│       ├── piece_scheduler.rs    # Streaming piece priority window & seek cursor logic
│       ├── subtitle.rs           # SRT/VTT parser & timing utilities
│       ├── wasm_bridge.rs        # wasm-bindgen bindings for browser MSE execution
│       └── wireguard_socks.rs    # WireGuard / SOCKS5 Kill Switch configuration engine
├── server/                       # Backend Express P2P & indexer modules
│   ├── bencode.ts                # Bencode encoder/decoder, .torrent builder & file preview classifier
│   ├── catalog.ts                # Default providers list & curated open-media catalog
│   ├── indexers.ts               # YTS, EZTV, Torrents-CSV, SolidTorrents & Nyaa search integrations
│   ├── p2p-libs.d.ts             # TypeScript declarations for BitTorrent protocol libraries
│   └── p2pEngine.ts              # High-speed BitTorrent P2P & byte-range streaming engine
├── src/                          # React 19 + TypeScript frontend
│   ├── App.tsx                   # App shell, navigation, search sync, queue & privacy state
│   ├── index.css                 # Tailwind CSS v4 import, font variables & custom scrollbars
│   ├── main.tsx                  # React DOM entry point
│   ├── components/
│   │   ├── DiscoverView.tsx      # Search bar, category tabs, provider toggles & custom RSS feeds
│   │   ├── MiniPlayerBar.tsx     # Persistent bottom playback bar across views
│   │   ├── OpenMagnetModal.tsx   # Paste magnet URI or drop local .torrent/media file
│   │   ├── PrivacyView.tsx       # WireGuard, SOCKS5 proxy & Kill Switch panel
│   │   ├── QueueView.tsx         # Background queue, speeds, progress & removal controls
│   │   ├── RustEngineView.tsx    # Cross-platform build targets & live Rust source browser
│   │   ├── Sidebar.tsx           # Branded navigation rail with app icon & developer credit
│   │   └── StreamingPlayerView.tsx # Video/audio player, fullscreen HUD, file reader, CC & styling
│   ├── lib/
│   │   ├── subtitles.ts          # SRT/VTT parser (ASS/HTML tag stripping) & format helpers
│   │   └── torrentDownload.ts    # Client helper to export/download .torrent files
│   └── types/
│       └── torrent.ts            # Shared TypeScript interfaces for server & client
├── server.ts                     # Express entry point (API routes + Vite dev / dist static serving)
├── index.html                    # HTML entry point with favicon, meta tags & Google Fonts (incl. Cairo)
├── package.json                  # Node.js scripts & dependencies
├── tsconfig.json                 # TypeScript configuration
├── vite.config.ts                # Vite 8 build configuration
├── .env.example                  # Sample environment variables
└── README.md                     # This documentation file
```

---

## Installation & Setup Guide

### Prerequisites

- **Node.js**: v20.0.0 or newer (v22 LTS recommended)
- **npm**: v10+ (bundled with Node.js)
- **Git**: To clone the repository
- *(Optional — for compiling the Rust crate)* **Rustup / Cargo** (`rustc` 1.78+), **`wasm-pack`**, and platform SDKs (NDK / Xcode / MSVC)

Verify your installed versions:

```bash
node -v
npm -v
```

### 1. Clone the Repository

```bash
git clone https://github.com/torrentwebplayer/torrentwebplayer.git
cd torrentwebplayer
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Contents of `.env.example`:

```env
# Optional: Required only if using server-side Gemini AI extensions.
GEMINI_API_KEY="MY_GEMINI_API_KEY"

# Optional: Public host URL where the application is served.
APP_URL="http://localhost:3000"
```

> **Note**: The core BitTorrent streaming engine, multi-indexer search, direct file reader, and online subtitle fetcher work out of the box **without** requiring any API keys.

### 3. Install Dependencies

```bash
npm install
```

### 4. Run in Development Mode

This starts the unified Express + Vite middleware server on port **`3000`**:

```bash
npm run dev
```

Open your browser and navigate to:

```text
http://localhost:3000
```

### 5. Build & Run for Production

Compile the frontend bundle into `dist/`:

```bash
npm run build
```

Launch the production server:

```bash
NODE_ENV=production npm start
```

The server listens on `http://0.0.0.0:3000`.

### 6. Type-Checking & Linting

Run TypeScript type checking across both frontend and backend:

```bash
npm run lint
```

Clean build artifacts:

```bash
npm run clean
```

---

## Rust Core & Cross-Platform Compilation

The `rust-core/` directory contains the standalone Rust library (`torrent-web-player` v1.0.0) with optimized release settings (`opt-level = 3`, `lto = true`, `codegen-units = 1`, `panic = "abort"`).

First, install Rust if you haven't already:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

### Web (WebAssembly — Zero Install)

Runs directly inside any modern browser using `wasm-bindgen` and `MediaSource` / `SourceBuffer`.

```bash
cargo install wasm-pack
wasm-pack build rust-core --target web --release
```

### Windows 10 & 11

Hardware-accelerated DXVA2 video output and Dolby/DTS passthrough:

```bash
rustup target add x86_64-pc-windows-msvc
cargo build --manifest-path rust-core/Cargo.toml --release --target x86_64-pc-windows-msvc
```

### macOS (Apple Silicon & Intel)

VideoToolbox hardware decoding and CoreAudio spatial surround output:

```bash
# Apple Silicon (M1 / M2 / M3 / M4)
rustup target add aarch64-apple-darwin
cargo build --manifest-path rust-core/Cargo.toml --release --target aarch64-apple-darwin

# Intel Macs
rustup target add x86_64-apple-darwin
cargo build --manifest-path rust-core/Cargo.toml --release --target x86_64-apple-darwin
```

### Linux (Desktop & Wayland)

VA-API hardware decoding, PipeWire audio, and native WireGuard kernel tunnel (`boringtun`):

```bash
rustup target add x86_64-unknown-linux-gnu
cargo build --manifest-path rust-core/Cargo.toml --release --target x86_64-unknown-linux-gnu
```

### Android (arm64-v8a)

MediaCodec zero-copy playback and background swarm service:

```bash
cargo install cargo-ndk
rustup target add aarch64-linux-android
cargo ndk -t arm64-v8a build --manifest-path rust-core/Cargo.toml --release
```

### iOS (arm64)

AVPlayer integration and NetworkExtension WireGuard Kill Switch:

```bash
rustup target add aarch64-apple-ios
cargo build --manifest-path rust-core/Cargo.toml --release --target aarch64-apple-ios
```

You can also browse, copy, and download every Rust source file directly inside the app under **Rust Core & Builds**.

---

## Complete Usage Guide

### Discover & Search
1. Open the **Discover & Search** tab.
2. Type any movie, TV series, album, artist, audiobook, document, or Linux ISO name into the search box.
3. Filter by category (`All`, `Movies`, `Series`, `Music`, `Podcasts`, `Audiobooks`, `Documents`, `Software`).
4. Expand the **Sources / Providers** section to toggle individual sites (YTS, EZTV, Torrents-CSV, SolidTorrents, Nyaa, Archive.org, LibriVox, Open Texts, Linux ISOs) or add a custom RSS / Torznab feed URL.
5. Click **Stream Now** to play immediately or **Add to Queue** to download/track in the background.

### Opening Magnet Links & Local `.torrent` Files
1. Click **Open Magnet / File** in the top bar.
2. Choose one of three options:
   - **Paste a `magnet:?xt=urn:btih:...` URI** to join the live DHT & tracker swarm immediately.
   - **Upload a `.torrent` file** — parsed locally via Bencode to display all embedded files immediately and initiate direct P2P piece streaming.
   - **Open a local media file** directly in the player without uploading it anywhere.

### Direct File Reading (All File Types)
When a torrent contains multiple files, open the **Direct Torrent Files** panel beside the player:
- TorrentWebPlayer automatically selects the best playable file (prioritizing `.mp4`/`.m4v`/`.webm`, then audio, then PDF/text/images).
- Click **any** file in the list to open it directly on demand — video streams, audio plays, PDFs render inline, text/code opens in a monospace reader, images display at full aspect ratio, and binaries offer a **Read Header Bytes (2 KB)** Hex/ASCII inspector.

### Fullscreen Player & Keyboard Shortcuts

Click the **Fullscreen** button in the player bar (or double-click the video) to enter edge-to-edge fullscreen mode. Controls fade out automatically after `2.8s` of inactivity while playing and reappear on mouse movement or touch.

| Shortcut | Action |
|---|---|
| `F` | Toggle Fullscreen / Exit Fullscreen |
| `Space` or `K` | Play / Pause |
| `←` (Left Arrow) | Rewind 10 seconds & update piece window |
| `→` (Right Arrow) | Jump forward 10 seconds & update piece window |
| `M` | Mute / Unmute |
| Double-click video | Toggle Fullscreen |

### Subtitles: Online Search, Appearance & Synchronization

Open subtitles via either the quick **`CC`** button in the player bar (works in fullscreen too) or the **Subtitles (.SRT / .VTT)** panel below the player:

1. **Auto-Loaded Torrent Subtitles**: Any `.srt` or `.vtt` file included inside the torrent is automatically fetched and added to the selector.
2. **Online Search**: Choose a language (`All Languages`, `Arabic (العربية)`, `English`, `French`, `Spanish`, `German`, `Turkish`), click **Find Subtitles**, and click **Apply / Select** on any result.
3. **Upload Local File**: Click **Load `.srt` / `.vtt`** to load any subtitle file from disk.
4. **Customize Style** (auto-saved):
   - Adjust **Font Size** (`14px`–`36px`).
   - Pick **Font Family / Police** (`Cairo (Arabic/Modern)`, `Sans Serif`, `Cinema Serif`, `Monospace`, `Display Bold`) and toggle **Bold (`B`)**.
   - Select **Text Color** and **Background Color + Opacity** (`40%`, `65%`, `85%`, `100%`, or `None` with high-contrast shadow).
5. **Fix Sync Drift**: Use `-2s`, `-0.5s`, `-0.1s`, `Reset`, `+0.1s`, `+0.5s`, `+2s`, or the continuous sync slider (`-15s` to `+15s`) to align dialogue perfectly with audio.

### Download Queue & `.torrent` Export
- Track multiple concurrent streams/downloads in **Download Queue**.
- Pause, resume, switch active playback, or remove items (removing a live P2P session cleanly tears down peer sockets and frees memory).
- Click **Download .torrent** inside the player to download the original `.torrent` file or a newly synthesized Bencode `.torrent` file complete with tracker and WebSeed entries.

---

## Privacy, WireGuard & SOCKS5 Kill Switch

Open the **Privacy & Guard** tab to configure:
- **Routing Mode**: `WireGuard Tunnel`, `SOCKS5 Proxy`, `WireGuard + SOCKS5`, or `Direct P2P (Zero Relay)`.
- **Kill Switch**: When enabled, disconnecting the encrypted tunnel (or switching to Direct mode) immediately halts swarm discovery, search calls, and piece fetching in the UI to prevent accidental leaks.
- **WireGuard Parameters**: Endpoint, public key, and assigned CIDR address.
- **SOCKS5 Proxy Parameters**: Host, port, and remote DNS resolution toggle.

All privacy preferences are stored locally in your browser (`twp_privacy_v1`) and never transmitted to any external server.

---

## Backend REST & HTTP 206 Streaming API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/providers` | Returns all configured built-in torrent providers. |
| `GET` | `/api/catalog` | Returns curated open-media catalog releases. |
| `GET` | `/api/search?q=&category=&providers=&customFeeds=` | Federated multi-indexer search with 60s in-memory caching & deduplication. |
| `POST` | `/api/p2p/add` | Starts or resumes a live P2P session from `magnetUri` or base64 `.torrent` (`torrentUrl` optional fast metadata path). |
| `GET` | `/api/p2p/status/:infoHash` | Live swarm telemetry: metadata state, discovered/connected/unchoked peers, download/upload Bps, verified pieces & 64-slot piece map. |
| `GET` | `/api/p2p/stream/:infoHash/:fileIndex` | HTTP `206 Partial Content` streaming endpoint (supports `Range`, `?download=1`, open-ended 3 MB chunking). |
| `GET` | `/api/p2p/read/:infoHash/:fileIndex?mode=full\|hex` | Reads arbitrary file contents directly from peers (`full` up to 8 MB, `hex` returns 2 KB Hex+ASCII dump). |
| `POST` | `/api/p2p/seek/:infoHash` | Moves the piece scheduler priority cursor to `{ ratio: 0..1 }`. |
| `DELETE` | `/api/p2p/:infoHash` | Destroys an active P2P session and closes all peer sockets. |
| `GET` | `/api/subtitles/search?q=&lang=` | Searches OpenSubtitles REST API across one or more languages (`ara`, `eng`, `fre`, `spa`, `ger`, `tur`, or `all`). |
| `GET` | `/api/subtitles/fetch?url=&lang=&encoding=` | Allowlisted subtitle fetcher with gzip decompression & automatic Windows-1256/1252 → UTF-8 decoding. |
| `GET` | `/api/release-files?archiveId=` | Fetches Archive.org file list sorted by playable priority. |
| `GET` | `/api/resolve-by-name?name=` | Resolves fallback Archive.org direct files by release title. |
| `GET` | `/api/read-file?url=&mode=full\|hex` | Allowlisted remote file reader (PDF, text, images, 2 KB hex header). |
| `GET` | `/api/stream?url=` | Allowlisted HTTP `206` streaming proxy (`archive.org`, `upload.wikimedia.org`). |
| `POST` | `/api/parse-torrent` | Decodes a base64 `.torrent` payload via Bencode. |
| `POST` | `/api/download-torrent` | Fetches upstream `.torrent` or generates a Bencode `.torrent` file with WebSeeds. |
| `GET` | `/api/rust-files` | Serves the live source files from `rust-core/` to the UI explorer. |
| `GET` | `/api/release-note/:id` | Returns plain-text release manifest notes. |
| `GET` | `/api/fallback-audio/:id` | Generates a minimal playable WAV fallback stream. |

---

## Troubleshooting & Codec Compatibility Notes

- **Browser says container or codec cannot be decoded (MKV / AVI / AC-3 / DTS)**:
  Web browsers natively decode **MP4 (H.264 + AAC)** and **WebM (VP8/VP9/AV1 + Opus/Vorbis)**. For MKV, AVI, HEVC, or AC-3/DTS tracks, select an MP4/WebM file inside the torrent, click **Copy Stream URL (VLC / MPV)** and open it in VLC or MPV, or download the file directly.
- **Slow startup or buffering on a specific torrent**:
  Prefer releases with higher seed counts (`>= 60` seeds) and lighter file sizes (`720p` MP4 starts and seeks faster than `2160p` 4K). Remember you can click **Retry Direct Stream** if a swarm temporarily fluctuates.
- **Subtitles appear garbled or out of sync**:
  Arabic `.srt` files encoded in Windows-1256 are decoded automatically when fetched via the built-in online search. If timing differs between a movie rip and a subtitle release (e.g., BluRay vs WEB-DL), use the **Subtitle Sync Offset** slider (`-15s` to `+15s`) or `-0.1s` / `+0.1s` / `-0.5s` / `+0.5s` buttons.
- **UDP trackers blocked on restrictive networks**:
  The engine automatically uses DHT, `ut_pex`, HTTP trackers, and the `itorrents.org` metadata cache alongside UDP trackers.

---

## Contributing

Contributions, bug reports, indexer improvements, and Rust/WASM optimizations are welcome:

1. Fork the repository.
2. Create a feature branch: `git checkout -b feat/your-feature`.
3. Verify TypeScript & Vite build cleanly:
   ```bash
   npm run lint && npm run build
   ```
4. Open a pull request describing your changes clearly.

---

## License & Legal Notice

TorrentWebPlayer is open-source software dual-licensed under either:

- **MIT License**, or
- **Apache License, Version 2.0**

at your option.

**Legal Notice**: TorrentWebPlayer is a neutral peer-to-peer media player and protocol client. It does not host, store, or distribute copyrighted media files on any central server. Users are solely responsible for ensuring they have the legal right to access and stream content in their jurisdiction.

---

## Author & Attribution

<div align="center">

**Developed by Slimani Salim**

Built with Rust, TypeScript, React, Vite, Express & Tailwind CSS · Open Source (`MIT OR Apache-2.0`)

</div>
