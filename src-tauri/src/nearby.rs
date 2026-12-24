//! Ollama on another computer at home: the address you type for it ("an IP
//! or a name is enough") and a look round your network for one, only when you
//! ask. Ollama doesn't announce itself, so finding it means knocking on its
//! port (11434) at each address on your part of the network.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;

/// Ollama's port.
pub const PORT: u16 = 11434;

/// An address as you typed it, made into the one Bloom calls: "192.168.1.20"
/// or "desktop.local" gets `http://` and Ollama's port. One typed in full is
/// kept as it is.
pub fn address(typed: &str) -> String {
    let t = typed.trim().trim_end_matches('/');
    if t.is_empty() || t.contains("://") {
        return t.to_string();
    }
    let host_has_port = match t.rsplit_once(':') {
        // "[::1]:11434" or "desktop.local:8080"; a bare IPv6 address has colons too.
        Some((h, p)) => p.parse::<u16>().is_ok() && (!h.contains(':') || h.ends_with(']')),
        None => false,
    };
    if host_has_port {
        format!("http://{t}")
    } else if t.parse::<std::net::Ipv6Addr>().is_ok() {
        format!("http://[{t}]:{PORT}")
    } else {
        format!("http://{t}:{PORT}")
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Found {
    pub url: String,
    /// The computer's name when it gives one, else its address.
    pub name: String,
    pub version: String,
    /// Its models, biggest first, without the embedding ones.
    pub models: Vec<String>,
    /// This Mac's own Ollama.
    pub this_mac: bool,
}

/// This Mac's address on the network it would use to reach the internet.
/// Connecting a UDP socket sends nothing; it only picks the route.
fn own_address() -> Option<Ipv4Addr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.168.0.1:9").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(a) if a.is_private() => Some(a),
        _ => None,
    }
}

/// The addresses to try: this Mac, then everyone on its /24 (a home network).
/// Only private networks are looked round; on any other only this Mac.
fn candidates(own: Option<Ipv4Addr>) -> Vec<IpAddr> {
    let mut out = vec![IpAddr::V4(Ipv4Addr::LOCALHOST)];
    if let Some(a) = own {
        let [x, y, z, _] = a.octets();
        out.extend((1..=254).map(|n| Ipv4Addr::new(x, y, z, n)).filter(|ip| *ip != a).map(IpAddr::V4));
    }
    out
}

/// Ollama at `url`, if it answers: its version and models.
pub async fn probe(http: &reqwest::Client, url: &str, this_mac: bool) -> Option<Found> {
    let version: serde_json::Value = http.get(format!("{url}/api/version")).timeout(Duration::from_secs(2)).send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    let version = version["version"].as_str()?.to_string();
    let infos = crate::ollama::Ollama::new(http.clone(), url).model_infos().await.unwrap_or_default();
    let mut chat: Vec<_> = infos.into_iter().filter(|m| !m.embedding).collect();
    chat.sort_by(|a, b| b.size_gb.total_cmp(&a.size_gb));
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    Some(Found { url: url.to_string(), name: if this_mac { "This Mac".into() } else { host }, version, models: chat.into_iter().map(|m| m.name).collect(), this_mac })
}

/// Every Ollama on your network: a quick knock on its port at each address,
/// then a proper look at the ones that open. A second or two.
pub async fn find(http: &reqwest::Client) -> Vec<Found> {
    let open = knock(candidates(own_address())).await;
    let mut found = Vec::new();
    for ip in open {
        let this_mac = ip.is_loopback();
        let url = if this_mac { format!("http://localhost:{PORT}") } else { format!("http://{ip}:{PORT}") };
        if let Some(f) = probe(http, &url, this_mac).await {
            found.push(f);
        }
    }
    found
}

/// The addresses with Ollama's port open, in the order given.
async fn knock(ips: Vec<IpAddr>) -> Vec<IpAddr> {
    let gate = std::sync::Arc::new(tokio::sync::Semaphore::new(64));
    let mut tries = tokio::task::JoinSet::new();
    for (i, ip) in ips.into_iter().enumerate() {
        let gate = gate.clone();
        tries.spawn(async move {
            let _turn = gate.acquire_owned().await.ok()?;
            let at = SocketAddr::new(ip, PORT);
            matches!(tokio::time::timeout(Duration::from_millis(400), tokio::net::TcpStream::connect(at)).await, Ok(Ok(_))).then_some((i, ip))
        });
    }
    let mut open: Vec<(usize, IpAddr)> = tries.join_all().await.into_iter().flatten().collect();
    open.sort();
    open.into_iter().map(|(_, ip)| ip).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bare_address_gets_http_and_the_port() {
        assert_eq!(address("192.168.1.20"), "http://192.168.1.20:11434");
        assert_eq!(address(" desktop.local/ "), "http://desktop.local:11434");
        assert_eq!(address("desktop.local:8080"), "http://desktop.local:8080");
        assert_eq!(address("fe80::1"), "http://[fe80::1]:11434");
        assert_eq!(address("[::1]:11434"), "http://[::1]:11434");
        assert_eq!(address("http://localhost:11434/"), "http://localhost:11434");
        assert_eq!(address("https://gpu.example.com"), "https://gpu.example.com");
        assert_eq!(address(""), "");
    }

    #[test]
    fn only_a_private_network_is_looked_round() {
        assert_eq!(candidates(None), vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        let c = candidates(Some(Ipv4Addr::new(192, 168, 1, 7)));
        assert_eq!(c.len(), 254, "this Mac plus the 253 others");
        assert!(!c.contains(&IpAddr::V4(Ipv4Addr::new(192, 168, 1, 7))));
        assert!(c.contains(&IpAddr::V4(Ipv4Addr::new(192, 168, 1, 254))));
    }

    /// This Mac's own Ollama, found the way Find finds any (needs Ollama running).
    #[tokio::test]
    #[ignore]
    async fn try_this_macs_ollama() {
        let open = knock(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]).await;
        let found = probe(&reqwest::Client::new(), &address("localhost"), true).await;
        println!("own address {:?}; open {open:?}; {found:#?}", own_address());
        assert!(found.is_some_and(|f| !f.models.is_empty()));
    }

    #[tokio::test]
    async fn knocking_finds_an_open_port() {
        // Something listening on Ollama's port here may be a real Ollama; skip then.
        let Ok(l) = tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await else { return };
        let got = knock(vec![IpAddr::V4(Ipv4Addr::new(127, 0, 0, 2)), IpAddr::V4(Ipv4Addr::LOCALHOST)]).await;
        drop(l);
        assert!(got.contains(&IpAddr::V4(Ipv4Addr::LOCALHOST)));
    }
}
