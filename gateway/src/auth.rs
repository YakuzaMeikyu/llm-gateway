use axum::http::{header::AUTHORIZATION, HeaderMap};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

pub const TOKEN_PREFIX: &str = "wr_";

pub fn sign_agent_token(secret: &[u8], agent_id: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret).expect("hmac keys may have any length");
    mac.update(agent_id.as_bytes());
    let signature = mac.finalize().into_bytes();
    format!(
        "{}{}.{}",
        TOKEN_PREFIX,
        URL_SAFE_NO_PAD.encode(agent_id.as_bytes()),
        URL_SAFE_NO_PAD.encode(signature)
    )
}

pub fn verify_agent_token(secret: &[u8], token: &str) -> Option<String> {
    let rest = token.strip_prefix(TOKEN_PREFIX)?;
    let (payload_part, signature_part) = rest.split_once('.')?;
    if payload_part.is_empty() || signature_part.is_empty() || signature_part.contains('.') {
        return None;
    }
    let payload = URL_SAFE_NO_PAD.decode(payload_part).ok()?;
    let signature = URL_SAFE_NO_PAD.decode(signature_part).ok()?;
    let agent_id = std::str::from_utf8(&payload).ok()?;
    if agent_id.is_empty() {
        return None;
    }
    let mut mac = HmacSha256::new_from_slice(secret).ok()?;
    mac.update(agent_id.as_bytes());
    mac.verify_slice(&signature).ok()?;
    Some(agent_id.to_owned())
}

pub fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() || token.contains(' ') {
        return None;
    }
    Some(token)
}

pub fn authenticate(secret: &[u8], headers: &HeaderMap) -> Option<String> {
    verify_agent_token(secret, bearer_token(headers)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    const SECRET: &[u8] = b"test-secret";
    const KNOWN_TOKEN: &str = "wr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0";

    #[test]
    fn token_vectors_match_shared_contract() {
        use crate::pricing::PRICING_VECTORS_JSON;
        let vectors: serde_json::Value = serde_json::from_str(PRICING_VECTORS_JSON).unwrap();
        let cases = vectors["tokenVectors"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let secret = case["secret"].as_str().unwrap();
            let agent_id = case["agentId"].as_str().unwrap();
            let token = case["token"].as_str().unwrap();
            assert_eq!(
                sign_agent_token(secret.as_bytes(), agent_id),
                token,
                "token vector {agent_id}"
            );
        }
    }

    #[test]
    fn signed_token_matches_known_vector() {
        assert_eq!(sign_agent_token(SECRET, "u0001"), KNOWN_TOKEN);
    }

    #[test]
    fn verifies_valid_token() {
        let token = sign_agent_token(SECRET, "u0001");
        assert_eq!(verify_agent_token(SECRET, &token).as_deref(), Some("u0001"));
        let unicode = sign_agent_token(SECRET, "u-测试-42");
        assert_eq!(verify_agent_token(SECRET, &unicode).as_deref(), Some("u-测试-42"));
    }

    #[test]
    fn rejects_tampered_signature() {
        let (head, signature) = KNOWN_TOKEN.split_once('.').unwrap();
        let mut chars: Vec<char> = signature.chars().collect();
        chars[0] = if chars[0] == 'A' { 'B' } else { 'A' };
        let tampered = format!("{}.{}", head, chars.into_iter().collect::<String>());
        assert!(verify_agent_token(SECRET, &tampered).is_none());
    }

    #[test]
    fn rejects_substituted_payload() {
        let (_, signature) = KNOWN_TOKEN.split_once('.').unwrap();
        let forged = format!(
            "wr_{}.{}",
            URL_SAFE_NO_PAD.encode(b"u0002"),
            signature
        );
        assert!(verify_agent_token(SECRET, &forged).is_none());
    }

    #[test]
    fn rejects_wrong_secret() {
        assert!(verify_agent_token(b"other-secret", KNOWN_TOKEN).is_none());
    }

    #[test]
    fn rejects_bad_prefix_and_shape() {
        let cases = [
            "",
            "wr_",
            "xr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0",
            "wr_dTAwMDE",
            "wr_.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0",
            "wr_dTAwMDE.",
            "wr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0.extra",
            "Bearer wr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0",
            "wr_dTAwMDE=.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0",
            "wr_@@@.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0",
            "wr_dTAwMDE.@@@",
        ];
        for case in cases {
            assert!(verify_agent_token(SECRET, case).is_none(), "accepted {case:?}");
        }
    }

    #[test]
    fn rejects_non_utf8_agent_id_even_with_valid_mac() {
        let raw = [0xffu8, 0xfe, 0xfd];
        let mut mac = HmacSha256::new_from_slice(SECRET).unwrap();
        mac.update(&raw);
        let signature = mac.finalize().into_bytes();
        let token = format!(
            "wr_{}.{}",
            URL_SAFE_NO_PAD.encode(raw),
            URL_SAFE_NO_PAD.encode(signature)
        );
        assert!(verify_agent_token(SECRET, &token).is_none());
    }

    #[test]
    fn rejects_empty_agent_id() {
        let token = sign_agent_token(SECRET, "");
        assert!(verify_agent_token(SECRET, &token).is_none());
    }

    #[test]
    fn bearer_extraction() {
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer wr_abc.def"));
        assert_eq!(bearer_token(&headers), Some("wr_abc.def"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("bearer wr_abc.def"));
        assert_eq!(bearer_token(&headers), Some("wr_abc.def"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert_eq!(bearer_token(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert_eq!(bearer_token(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer wr_abc.def extra"));
        assert_eq!(bearer_token(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("wr_abc.def"));
        assert_eq!(bearer_token(&headers), None);
        headers.remove(AUTHORIZATION);
        assert_eq!(bearer_token(&headers), None);
    }

    #[test]
    fn authenticate_combines_scheme_and_signature() {
        let token = sign_agent_token(SECRET, "u0001");
        let mut headers = HeaderMap::new();
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
        );
        assert_eq!(authenticate(SECRET, &headers).as_deref(), Some("u0001"));
        assert!(authenticate(b"other", &headers).is_none());
    }
}
