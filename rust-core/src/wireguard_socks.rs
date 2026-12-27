use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    DirectP2p,
    WireGuard,
    Socks5,
    WireGuardPlusSocks5,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TunnelStatus {
    Connected,
    Disconnected,
    BlockedByKillSwitch,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WireGuardConfig {
    pub endpoint: String,
    pub public_key: String,
    pub interface_cidr: String,
    pub mtu: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Socks5Config {
    pub host: String,
    pub port: u16,
    pub auth_enabled: bool,
    pub resolve_dns_remotely: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkGuard {
    pub mode: ProxyMode,
    pub kill_switch_enabled: bool,
    pub tunnel_authenticated: bool,
    pub no_relay_streaming: bool,
    pub wireguard: WireGuardConfig,
    pub socks5: Socks5Config,
}

impl NetworkGuard {
    /// Returns whether swarm peer connections and tracker announces are permitted.
    /// When `kill_switch_enabled` is true and the encrypted tunnel is down,
    /// all outbound BitTorrent traffic is immediately halted to prevent IP leaks.
    pub fn evaluate_egress(&self) -> TunnelStatus {
        match self.mode {
            ProxyMode::DirectP2p => {
                if self.kill_switch_enabled {
                    TunnelStatus::BlockedByKillSwitch
                } else {
                    TunnelStatus::Connected
                }
            }
            ProxyMode::WireGuard | ProxyMode::Socks5 | ProxyMode::WireGuardPlusSocks5 => {
                if self.tunnel_authenticated {
                    TunnelStatus::Connected
                } else if self.kill_switch_enabled {
                    TunnelStatus::BlockedByKillSwitch
                } else {
                    TunnelStatus::Disconnected
                }
            }
        }
    }
}
