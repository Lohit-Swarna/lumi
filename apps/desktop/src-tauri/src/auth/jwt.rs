//! ID token validation (OpenID Connect Core 3.1.3.7): JWS signature against the provider's JWKS
//! (RS256 or ES256 only; the header's `kid` and `alg` must match a signing key), then `iss`, `aud`
//! (and `azp`), `exp`, `nbf` with a small leeway, and `nonce`.

use super::error::{AuthError, AuthResult};
use super::pkce::same;
use super::provider::IssuerRule;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ring::signature;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Clock skew allowed for `exp` / `nbf` / `iat`, in seconds.
pub const LEEWAY_S: i64 = 120;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Jwk {
    pub kty: String,
    #[serde(default)]
    pub kid: Option<String>,
    #[serde(default)]
    pub alg: Option<String>,
    #[serde(default, rename = "use")]
    pub use_: Option<String>,
    // RSA
    #[serde(default)]
    pub n: Option<String>,
    #[serde(default)]
    pub e: Option<String>,
    // EC
    #[serde(default)]
    pub crv: Option<String>,
    #[serde(default)]
    pub x: Option<String>,
    #[serde(default)]
    pub y: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Jwks {
    #[serde(default)]
    pub keys: Vec<Jwk>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Header {
    pub alg: String,
    #[serde(default)]
    pub kid: Option<String>,
}

/// The claims Lumi uses.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Claims {
    pub iss: String,
    pub sub: String,
    #[serde(default)]
    pub aud: Value,
    pub exp: i64,
    #[serde(default)]
    pub nbf: Option<i64>,
    #[serde(default)]
    pub iat: Option<i64>,
    #[serde(default)]
    pub nonce: Option<String>,
    #[serde(default)]
    pub azp: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub email_verified: Option<Value>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub given_name: Option<String>,
    #[serde(default)]
    pub picture: Option<String>,
    /// Microsoft: tenant id (for the issuer) and the sign-in name
    #[serde(default)]
    pub tid: Option<String>,
    #[serde(default)]
    pub preferred_username: Option<String>,
}

impl Claims {
    /// The best email the token offers (Microsoft personal accounts often carry it only in
    /// `preferred_username`).
    pub fn best_email(&self) -> String {
        self.email
            .clone()
            .filter(|e| e.contains('@'))
            .or_else(|| self.preferred_username.clone().filter(|e| e.contains('@')))
            .unwrap_or_default()
    }
}

/// What the token must say.
pub struct Expect<'a> {
    pub issuer: &'a IssuerRule,
    pub client_id: &'a str,
    /// `Some` for a token from an authorization request; refreshed tokens carry none
    pub nonce: Option<&'a str>,
    /// seconds since the Unix epoch
    pub now: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum KeyLookup {
    /// no key in the JWKS matches the header: the caller may fetch the JWKS again once
    NotFound,
}

fn b64(part: &str, what: &str) -> AuthResult<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).map_err(|_| AuthError::invalid(format!("ID token {what} is not base64url")))
}

fn split(token: &str) -> AuthResult<(&str, &str, &str)> {
    let mut it = token.split('.');
    match (it.next(), it.next(), it.next(), it.next()) {
        (Some(h), Some(p), Some(s), None) if !h.is_empty() && !p.is_empty() && !s.is_empty() => Ok((h, p, s)),
        _ => Err(AuthError::invalid("ID token is not a signed JWT")),
    }
}

pub fn header(token: &str) -> AuthResult<Header> {
    let (h, _, _) = split(token)?;
    serde_json::from_slice(&b64(h, "header")?).map_err(|_| AuthError::invalid("ID token header is not JSON"))
}

/// The keys of `jwks` that may have signed a token with this header.
fn candidates<'a>(jwks: &'a Jwks, h: &Header) -> Vec<&'a Jwk> {
    let kty = match h.alg.as_str() {
        "RS256" => "RSA",
        "ES256" => "EC",
        _ => return vec![],
    };
    jwks.keys
        .iter()
        .filter(|k| k.kty == kty)
        .filter(|k| k.use_.as_deref().map(|u| u == "sig").unwrap_or(true))
        .filter(|k| k.alg.as_deref().map(|a| a == h.alg).unwrap_or(true))
        .filter(|k| kty != "EC" || k.crv.as_deref() == Some("P-256"))
        .filter(|k| match (&h.kid, &k.kid) {
            (Some(want), Some(have)) => want == have,
            (Some(_), None) => false,
            (None, _) => true,
        })
        .collect()
}

fn verify_with(key: &Jwk, alg: &str, message: &[u8], sig: &[u8]) -> bool {
    match alg {
        "RS256" => {
            let (Some(n), Some(e)) = (&key.n, &key.e) else { return false };
            let (Ok(n), Ok(e)) = (URL_SAFE_NO_PAD.decode(n), URL_SAFE_NO_PAD.decode(e)) else { return false };
            signature::RsaPublicKeyComponents { n: &n, e: &e }
                .verify(&signature::RSA_PKCS1_2048_8192_SHA256, message, sig)
                .is_ok()
        }
        "ES256" => {
            let (Some(x), Some(y)) = (&key.x, &key.y) else { return false };
            let (Ok(x), Ok(y)) = (URL_SAFE_NO_PAD.decode(x), URL_SAFE_NO_PAD.decode(y)) else { return false };
            if x.len() != 32 || y.len() != 32 || sig.len() != 64 {
                return false;
            }
            let mut point = Vec::with_capacity(65);
            point.push(0x04);
            point.extend_from_slice(&x);
            point.extend_from_slice(&y);
            signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, point).verify(message, sig).is_ok()
        }
        _ => false,
    }
}

/// Check the signature only. `Err(Ok(KeyLookup::NotFound))`: no matching key (refresh the JWKS);
/// `Err(Err(e))`: a bad token.
pub fn verify_signature(token: &str, jwks: &Jwks) -> Result<Header, Result<KeyLookup, AuthError>> {
    let (h64, p64, s64) = split(token).map_err(Err)?;
    let h = header(token).map_err(Err)?;
    if h.alg != "RS256" && h.alg != "ES256" {
        return Err(Err(AuthError::invalid(format!("ID token algorithm {} is not accepted", h.alg))));
    }
    let keys = candidates(jwks, &h);
    if keys.is_empty() {
        return Err(Ok(KeyLookup::NotFound));
    }
    let sig = b64(s64, "signature").map_err(Err)?;
    let message = format!("{h64}.{p64}");
    if keys.iter().any(|k| verify_with(k, &h.alg, message.as_bytes(), &sig)) {
        Ok(h)
    } else {
        Err(Err(AuthError::invalid("ID token signature does not verify")))
    }
}

fn payload(token: &str) -> AuthResult<Claims> {
    let (_, p, _) = split(token)?;
    serde_json::from_slice(&b64(p, "payload")?).map_err(|_| AuthError::invalid("ID token claims are missing or malformed"))
}

fn issuer_ok(rule: &IssuerRule, claims: &Claims) -> bool {
    match rule {
        IssuerRule::Exact(list) => list.iter().any(|i| i == &claims.iss),
        IssuerRule::TenantTemplate(t) => {
            let Some(tid) = &claims.tid else { return false };
            let guid = tid.len() == 36 && tid.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
            guid && t.replace("{tenantid}", tid) == claims.iss
        }
    }
}

/// Check the claims of a token whose signature was verified.
pub fn check_claims(claims: &Claims, exp: &Expect) -> AuthResult<()> {
    if !issuer_ok(exp.issuer, claims) {
        return Err(AuthError::invalid("ID token issuer does not match"));
    }
    if claims.sub.is_empty() {
        return Err(AuthError::invalid("ID token has no subject"));
    }
    let auds: Vec<String> = match &claims.aud {
        Value::String(s) => vec![s.clone()],
        Value::Array(a) => a.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        _ => vec![],
    };
    if !auds.iter().any(|a| a == exp.client_id) {
        return Err(AuthError::invalid("ID token is for another app"));
    }
    if auds.len() > 1 && claims.azp.as_deref() != Some(exp.client_id) {
        return Err(AuthError::invalid("ID token authorized party does not match"));
    }
    if let Some(azp) = &claims.azp {
        if azp != exp.client_id {
            return Err(AuthError::invalid("ID token authorized party does not match"));
        }
    }
    if claims.exp + LEEWAY_S < exp.now {
        return Err(AuthError::invalid("ID token has expired"));
    }
    if let Some(nbf) = claims.nbf {
        if nbf - LEEWAY_S > exp.now {
            return Err(AuthError::invalid("ID token is not valid yet"));
        }
    }
    if let Some(iat) = claims.iat {
        if iat - LEEWAY_S > exp.now {
            return Err(AuthError::invalid("ID token was issued in the future"));
        }
    }
    if let Some(want) = exp.nonce {
        match &claims.nonce {
            Some(got) if same(got, want) => {}
            _ => return Err(AuthError::invalid("ID token nonce does not match")),
        }
    }
    Ok(())
}

/// Full validation. `Err(Ok(NotFound))` asks the caller to fetch the JWKS again and retry once.
pub fn validate(token: &str, jwks: &Jwks, exp: &Expect) -> Result<Claims, Result<KeyLookup, AuthError>> {
    verify_signature(token, jwks)?;
    let claims = payload(token).map_err(Err)?;
    check_claims(&claims, exp).map_err(Err)?;
    Ok(claims)
}

#[cfg(test)]
pub mod testkeys {
    //! Signing helpers for tests: an ES256 key made fresh with `ring`, and a fixed RSA test key
    //! (ring cannot generate RSA keys; this one was made with `openssl genpkey` for these tests only).
    use super::*;
    use ring::rand::SystemRandom;
    use ring::signature::{EcdsaKeyPair, KeyPair, RsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING, RSA_PKCS1_SHA256};

    pub const RSA_PKCS8_PEM: &str = include_str!("testdata/rsa_test_key.pem");

    fn pem_der(pem: &str) -> Vec<u8> {
        let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
        base64::engine::general_purpose::STANDARD.decode(body).expect("pem")
    }

    pub struct Signer {
        pub kid: String,
        pub alg: &'static str,
        ec: Option<EcdsaKeyPair>,
        rsa: Option<RsaKeyPair>,
    }

    impl Signer {
        pub fn es256(kid: &str) -> Self {
            let rng = SystemRandom::new();
            let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
            let kp = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng).unwrap();
            Self { kid: kid.into(), alg: "ES256", ec: Some(kp), rsa: None }
        }

        pub fn rs256(kid: &str) -> Self {
            let kp = RsaKeyPair::from_pkcs8(&pem_der(RSA_PKCS8_PEM)).expect("rsa test key");
            Self { kid: kid.into(), alg: "RS256", ec: None, rsa: Some(kp) }
        }

        pub fn jwk(&self) -> Jwk {
            if let Some(ec) = &self.ec {
                let pk = ec.public_key().as_ref();
                Jwk {
                    kty: "EC".into(),
                    kid: Some(self.kid.clone()),
                    alg: Some("ES256".into()),
                    use_: Some("sig".into()),
                    crv: Some("P-256".into()),
                    x: Some(URL_SAFE_NO_PAD.encode(&pk[1..33])),
                    y: Some(URL_SAFE_NO_PAD.encode(&pk[33..65])),
                    ..Default::default()
                }
            } else {
                let rsa = self.rsa.as_ref().unwrap();
                let public = ring::rsa::PublicKeyComponents::<Vec<u8>>::from(rsa.public());
                let trim = |b: &[u8]| b.iter().skip_while(|x| **x == 0).copied().collect::<Vec<u8>>();
                Jwk {
                    kty: "RSA".into(),
                    kid: Some(self.kid.clone()),
                    // Microsoft's keys carry no `alg`: leave it out to cover that case
                    alg: None,
                    use_: Some("sig".into()),
                    n: Some(URL_SAFE_NO_PAD.encode(trim(&public.n))),
                    e: Some(URL_SAFE_NO_PAD.encode(trim(&public.e))),
                    ..Default::default()
                }
            }
        }

        pub fn sign_with_header(&self, header: &Value, claims: &Value) -> String {
            let h = URL_SAFE_NO_PAD.encode(serde_json::to_vec(header).unwrap());
            let p = URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).unwrap());
            let msg = format!("{h}.{p}");
            let rng = SystemRandom::new();
            let sig = if let Some(ec) = &self.ec {
                ec.sign(&rng, msg.as_bytes()).unwrap().as_ref().to_vec()
            } else {
                let rsa = self.rsa.as_ref().unwrap();
                let mut sig = vec![0u8; rsa.public().modulus_len()];
                rsa.sign(&RSA_PKCS1_SHA256, &rng, msg.as_bytes(), &mut sig).unwrap();
                sig
            };
            format!("{msg}.{}", URL_SAFE_NO_PAD.encode(sig))
        }

        pub fn sign(&self, claims: &Value) -> String {
            self.sign_with_header(&serde_json::json!({"alg": self.alg, "kid": self.kid, "typ": "JWT"}), claims)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testkeys::Signer;
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000;

    fn claims() -> Value {
        json!({"iss": "https://issuer.test", "sub": "user-1", "aud": "client-1", "exp": NOW + 3600, "iat": NOW - 5,
               "nonce": "n-123", "email": "priya@example.com", "name": "Priya Shah"})
    }

    fn rule() -> IssuerRule {
        IssuerRule::Exact(vec!["https://issuer.test".into()])
    }

    fn expect<'a>(r: &'a IssuerRule, nonce: Option<&'a str>) -> Expect<'a> {
        Expect { issuer: r, client_id: "client-1", nonce, now: NOW }
    }

    fn jwks(signers: &[&Signer]) -> Jwks {
        Jwks { keys: signers.iter().map(|s| s.jwk()).collect() }
    }

    fn err(r: Result<Claims, Result<KeyLookup, AuthError>>) -> String {
        match r {
            Ok(_) => "ok".into(),
            Err(Ok(KeyLookup::NotFound)) => "not found".into(),
            Err(Err(e)) => e.detail,
        }
    }

    #[test]
    fn es256_and_rs256_tokens_validate() {
        let r = rule();
        for s in [Signer::es256("ec-1"), Signer::rs256("rsa-1")] {
            let token = s.sign(&claims());
            let c = validate(&token, &jwks(&[&s]), &expect(&r, Some("n-123"))).expect("valid");
            assert_eq!(c.sub, "user-1");
            assert_eq!(c.best_email(), "priya@example.com");
        }
    }

    #[test]
    fn picks_the_key_by_kid_among_several() {
        let r = rule();
        let a = Signer::es256("a");
        let b = Signer::es256("b");
        let rsa = Signer::rs256("r");
        let set = jwks(&[&a, &rsa, &b]);
        assert!(validate(&b.sign(&claims()), &set, &expect(&r, None)).is_ok());
        assert!(validate(&rsa.sign(&claims()), &set, &expect(&r, None)).is_ok());
    }

    #[test]
    fn signature_problems() {
        let r = rule();
        let good = Signer::es256("k");
        let other = Signer::es256("k"); // same kid, different key
        let token = other.sign(&claims());
        assert_eq!(err(validate(&token, &jwks(&[&good]), &expect(&r, None))), "ID token signature does not verify");
        // unknown kid: the caller refreshes the JWKS
        let unknown = Signer::es256("rotated").sign(&claims());
        assert_eq!(err(validate(&unknown, &jwks(&[&good]), &expect(&r, None))), "not found");
        // tampered payload
        let t = good.sign(&claims());
        let mut parts: Vec<&str> = t.split('.').collect();
        let forged = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&json!({"iss": "https://issuer.test", "sub": "admin", "aud": "client-1", "exp": NOW + 10})).unwrap());
        parts[1] = &forged;
        assert_eq!(err(validate(&parts.join("."), &jwks(&[&good]), &expect(&r, None))), "ID token signature does not verify");
        // not a JWT
        assert!(err(validate("abc.def", &jwks(&[&good]), &expect(&r, None))).contains("not a signed JWT"));
    }

    #[test]
    fn alg_must_match_the_key_and_be_allowed() {
        let r = rule();
        let ec = Signer::es256("k");
        // header says RS256 but the only key with that kid is EC: no candidate
        let t = ec.sign_with_header(&json!({"alg": "RS256", "kid": "k"}), &claims());
        assert_eq!(err(validate(&t, &jwks(&[&ec]), &expect(&r, None))), "not found");
        // a key that declares another alg is not used
        let mut set = jwks(&[&ec]);
        set.keys[0].alg = Some("ES384".into());
        assert_eq!(err(validate(&ec.sign(&claims()), &set, &expect(&r, None))), "not found");
        // encryption keys are not used for signatures
        let mut set = jwks(&[&ec]);
        set.keys[0].use_ = Some("enc".into());
        assert_eq!(err(validate(&ec.sign(&claims()), &set, &expect(&r, None))), "not found");
        // "none" and HMAC are refused outright
        for alg in ["none", "HS256"] {
            let t = ec.sign_with_header(&json!({"alg": alg, "kid": "k"}), &claims());
            assert!(err(validate(&t, &jwks(&[&ec]), &expect(&r, None))).contains("not accepted"), "{alg}");
        }
    }

    #[test]
    fn claim_checks() {
        let r = rule();
        let s = Signer::es256("k");
        let set = jwks(&[&s]);
        let check = |patch: Value, nonce: Option<&str>| {
            let mut c = claims();
            for (k, v) in patch.as_object().unwrap() {
                c[k] = v.clone();
            }
            err(validate(&s.sign(&c), &set, &expect(&r, nonce)))
        };
        assert_eq!(check(json!({}), Some("n-123")), "ok");
        assert_eq!(check(json!({"iss": "https://evil.test"}), None), "ID token issuer does not match");
        assert_eq!(check(json!({"aud": "someone-else"}), None), "ID token is for another app");
        assert_eq!(check(json!({"aud": ["client-1", "x"]}), None), "ID token authorized party does not match");
        assert_eq!(check(json!({"aud": ["client-1", "x"], "azp": "client-1"}), None), "ok");
        assert_eq!(check(json!({"aud": ["client-1"]}), None), "ok");
        assert_eq!(check(json!({"azp": "x"}), None), "ID token authorized party does not match");
        // expiry with leeway
        assert_eq!(check(json!({"exp": NOW - LEEWAY_S + 1}), None), "ok");
        assert_eq!(check(json!({"exp": NOW - LEEWAY_S - 1}), None), "ID token has expired");
        assert_eq!(check(json!({"nbf": NOW + LEEWAY_S - 1}), None), "ok");
        assert_eq!(check(json!({"nbf": NOW + LEEWAY_S + 60}), None), "ID token is not valid yet");
        assert_eq!(check(json!({"iat": NOW + 3600}), None), "ID token was issued in the future");
        // nonce
        assert_eq!(check(json!({"nonce": "other"}), Some("n-123")), "ID token nonce does not match");
        assert_eq!(check(json!({"nonce": null}), Some("n-123")), "ID token nonce does not match");
        assert_eq!(check(json!({"nonce": "anything"}), None), "ok", "refreshed tokens are not checked for a nonce");
        assert_eq!(check(json!({"sub": ""}), None), "ID token has no subject");
    }

    #[test]
    fn microsoft_tenant_issuer() {
        let r = IssuerRule::TenantTemplate("https://login.microsoftonline.com/{tenantid}/v2.0".into());
        let s = Signer::rs256("k");
        let set = jwks(&[&s]);
        let tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
        let mut c = claims();
        c["iss"] = json!(format!("https://login.microsoftonline.com/{tid}/v2.0"));
        c["tid"] = json!(tid);
        c["email"] = Value::Null;
        c["preferred_username"] = json!("sam@outlook.com");
        let got = validate(&s.sign(&c), &set, &expect(&r, None)).unwrap();
        assert_eq!(got.best_email(), "sam@outlook.com");
        // tid and iss disagree
        c["tid"] = json!("00000000-0000-0000-0000-000000000000");
        assert_eq!(err(validate(&s.sign(&c), &set, &expect(&r, None))), "ID token issuer does not match");
        // no tid
        c["tid"] = Value::Null;
        assert_eq!(err(validate(&s.sign(&c), &set, &expect(&r, None))), "ID token issuer does not match");
    }
}
