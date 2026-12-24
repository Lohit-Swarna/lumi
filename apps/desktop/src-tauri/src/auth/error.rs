//! Sign-in errors. Each carries a stable `code` for the UI (which shows its own friendly words) and a
//! short technical `detail` for the log. Secrets never go into either.

use serde::Serialize;
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// the person closed the window or pressed Cancel in Lumi
    Cancelled,
    /// the provider says the person said no (`error=access_denied`)
    Denied,
    /// no answer from the browser within 5 minutes
    Timeout,
    /// the provider could not be reached
    Network,
    /// the provider answered with something Lumi cannot accept (bad token, bad signature, wrong state)
    Invalid,
    /// the provider refused the saved sign-in (`invalid_grant`): sign in again
    Expired,
    /// the OS keychain is not available (Linux without a Secret Service daemon)
    Keychain,
    /// this provider is not set up in this copy of Lumi
    Unavailable,
    /// another sign-in is already waiting for the browser
    Busy,
    /// Lumi's engine did not accept the request
    Engine,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthError {
    pub code: ErrorCode,
    pub detail: String,
}

impl AuthError {
    pub fn new(code: ErrorCode, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into() }
    }
    pub fn invalid(detail: impl Into<String>) -> Self {
        Self::new(ErrorCode::Invalid, detail)
    }
    pub fn network(detail: impl Into<String>) -> Self {
        Self::new(ErrorCode::Network, detail)
    }
    pub fn keychain(detail: impl Into<String>) -> Self {
        Self::new(ErrorCode::Keychain, detail)
    }
    /// For the UI: `"<code>: <detail>"`; the UI only looks at the code.
    pub fn to_ui(&self) -> String {
        let code = serde_json::to_value(&self.code).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        format!("{code}: {}", self.detail)
    }
}

impl fmt::Display for AuthError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.to_ui())
    }
}

impl std::error::Error for AuthError {}

impl From<reqwest::Error> for AuthError {
    fn from(e: reqwest::Error) -> Self {
        // no URL in the message: authorization codes and tokens can be in query strings
        let e = e.without_url();
        AuthError::network(crate::health::short_error(&e))
    }
}

pub type AuthResult<T> = Result<T, AuthError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ui_string_starts_with_the_code() {
        assert_eq!(AuthError::new(ErrorCode::Timeout, "no answer").to_ui(), "timeout: no answer");
        assert_eq!(AuthError::new(ErrorCode::Keychain, "x").to_ui(), "keychain: x");
    }
}
