//! PKCE (RFC 7636, S256), `state` and `nonce`: random URL-safe strings from the OS random source.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ring::rand::{SecureRandom, SystemRandom};

/// `n` random bytes as unpadded base64url (43 characters for 32 bytes).
pub fn random_string(n: usize) -> String {
    let mut buf = vec![0u8; n];
    SystemRandom::new().fill(&mut buf).expect("OS random source");
    URL_SAFE_NO_PAD.encode(buf)
}

/// S256 code challenge: base64url(SHA-256(verifier)), unpadded.
pub fn challenge(verifier: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(d.as_ref())
}

/// The secrets of one authorization request.
#[derive(Clone, Debug)]
pub struct AuthRequest {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
    pub nonce: String,
}

impl AuthRequest {
    pub fn new() -> Self {
        // 32 bytes -> a 43-character verifier (RFC 7636 allows 43..=128 of [A-Za-z0-9-._~])
        let verifier = random_string(32);
        let challenge = challenge(&verifier);
        Self { verifier, challenge, state: random_string(24), nonce: random_string(24) }
    }
}

impl Default for AuthRequest {
    fn default() -> Self {
        Self::new()
    }
}

/// Constant-time comparison for `state` and `nonce`.
pub fn same(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc7636_appendix_b_vector() {
        // RFC 7636, Appendix B
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn verifier_shape_and_uniqueness() {
        let a = AuthRequest::new();
        let b = AuthRequest::new();
        assert_eq!(a.verifier.len(), 43);
        assert!(a.verifier.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(a.verifier, b.verifier);
        assert_ne!(a.state, b.state);
        assert_ne!(a.nonce, b.nonce);
        assert_ne!(a.state, a.nonce);
        assert_eq!(a.challenge, challenge(&a.verifier));
        assert!(!a.challenge.contains('='));
    }

    #[test]
    fn constant_time_compare() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "abcd"));
        assert!(!same("", "a"));
    }
}
