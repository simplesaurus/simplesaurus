//! The TLS every HTTPS request from the app uses (reqwest, through rustls):
//! aws-lc-rs, which agrees keys with the hybrid X25519MLKEM768 first, so
//! traffic recorded today can't be read later by a quantum computer. Servers
//! that don't offer it get plain X25519 as before.
//!
//! reqwest takes the process's default provider when one is installed, so
//! `install` must run before the first client is built (it's first in `run`).

use rustls::crypto::CryptoProvider;

/// Make aws-lc-rs the process's TLS provider. Safe to call more than once.
pub fn install() {
    let _ = CryptoProvider::install_default(rustls::crypto::aws_lc_rs::default_provider());
}

/// The provider in use: aws-lc-rs once `install` has run.
#[cfg(test)]
pub fn provider() -> Option<std::sync::Arc<CryptoProvider>> {
    CryptoProvider::get_default().cloned()
}

#[cfg(test)]
mod tests {
    use rustls::NamedGroup;

    #[test]
    fn key_agreement_is_post_quantum_first() {
        super::install();
        let p = super::provider().expect("installed");
        let groups: Vec<NamedGroup> = p.kx_groups.iter().map(|g| g.name()).collect();
        assert_eq!(groups.first(), Some(&NamedGroup::X25519MLKEM768), "offered first: {groups:?}");
        assert!(groups.contains(&NamedGroup::X25519), "servers without ML-KEM still connect");
    }

    /// Against a real server: Cloudflare's research page reports the key
    /// agreement each connection used. Needs the network, so run it by hand:
    /// cargo test --manifest-path src-tauri/Cargo.toml tls -- --ignored
    #[tokio::test]
    #[ignore]
    async fn a_real_server_agrees_keys_post_quantum() {
        super::install();
        let trace = reqwest::get("https://pq.cloudflareresearch.com/cdn-cgi/trace").await.unwrap().text().await.unwrap();
        assert!(trace.lines().any(|l| l == "kex=X25519MLKEM768"), "{trace}");
    }
}
