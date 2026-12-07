use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};

const SESSION_SECONDS: u64 = 120 * 60;
const ISSUER: &str = "rupan-api";
const AUDIENCE: &str = "rupan-annotation";

// 署名キーやセッションそのものをログへ出さないよう、Debugは実装しない。
#[derive(Clone)]
pub struct SessionSigner {
    encoding: EncodingKey,
    decoding: DecodingKey,
    validation: Validation,
}

#[derive(Clone, Serialize, Deserialize)]
struct Claims {
    iss: String,
    aud: String,
    scope: String,
    iat: u64,
    exp: u64,
}

#[derive(Serialize)]
pub struct SessionResponse {
    pub token: String,
    pub expires_at: u64,
}

impl SessionSigner {
    pub fn new(secret: &str) -> Result<Self, String> {
        // Secret Managerには、暗号学的乱数32バイトを64桁の16進数にした値を保存する。
        if secret.len() != 64 || !secret.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(
                "SESSION_SIGNING_KEYには暗号学的乱数で生成した64桁の16進数を設定してください"
                    .into(),
            );
        }
        let key: Vec<u8> = secret
            .as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect();
        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = 0;
        validation.set_required_spec_claims(&["exp", "iss", "aud"]);
        validation.set_issuer(&[ISSUER]);
        validation.set_audience(&[AUDIENCE]);
        Ok(Self {
            encoding: EncodingKey::from_secret(&key),
            decoding: DecodingKey::from_secret(&key),
            validation,
        })
    }

    pub fn issue(&self) -> Result<SessionResponse, jsonwebtoken::errors::Error> {
        let now = jsonwebtoken::get_current_timestamp();
        let claims = Claims {
            iss: ISSUER.into(),
            aud: AUDIENCE.into(),
            scope: "pnp".into(),
            iat: now,
            exp: now + SESSION_SECONDS,
        };
        Ok(SessionResponse {
            token: encode(&Header::new(Algorithm::HS256), &claims, &self.encoding)?,
            expires_at: claims.exp,
        })
    }

    pub fn accepts(&self, token: &str) -> bool {
        let Ok(data) = decode::<Claims>(token, &self.decoding, &self.validation) else {
            return false;
        };
        let now = jsonwebtoken::get_current_timestamp();
        let claims = data.claims;
        // 有効期限は延長せず、発行から120分まで。別用途の署名付きトークンも拒否する。
        claims.scope == "pnp"
            && claims.iat <= now
            && claims.exp > now
            && claims.exp.checked_sub(claims.iat) == Some(SESSION_SECONDS)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn sessions_last_120_minutes_and_survive_server_restart() {
        let signer = SessionSigner::new(KEY).unwrap();
        let session = signer.issue().unwrap();
        let claims = decode::<Claims>(&session.token, &signer.decoding, &signer.validation)
            .unwrap()
            .claims;
        assert_eq!(session.expires_at - claims.iat, 7200);
        assert!(SessionSigner::new(KEY).unwrap().accepts(&session.token));
        assert!(
            !SessionSigner::new(&"ab".repeat(32))
                .unwrap()
                .accepts(&session.token)
        );
    }

    #[test]
    fn rejects_tampering_expiration_wrong_purpose_and_algorithm() {
        let signer = SessionSigner::new(KEY).unwrap();
        let now = jsonwebtoken::get_current_timestamp();
        let valid = Claims {
            iss: ISSUER.into(),
            aud: AUDIENCE.into(),
            scope: "pnp".into(),
            iat: now,
            exp: now + SESSION_SECONDS,
        };
        let token = signer.issue().unwrap().token;
        let mut parts: Vec<_> = token.split('.').collect();
        parts[1] = "e30";
        assert!(!signer.accepts(&parts.join(".")));
        assert!(!signer.accepts("not-a-token"));
        for claims in [
            Claims {
                iat: now - SESSION_SECONDS,
                exp: now,
                ..valid.clone()
            },
            Claims {
                iat: now + 60,
                exp: now + 60 + SESSION_SECONDS,
                ..valid.clone()
            },
            Claims {
                exp: now + SESSION_SECONDS + 1,
                ..valid.clone()
            },
            Claims {
                iss: "other".into(),
                ..valid.clone()
            },
            Claims {
                aud: "other".into(),
                ..valid.clone()
            },
            Claims {
                scope: "admin".into(),
                ..valid.clone()
            },
        ] {
            assert!(!signer.accepts(
                &encode(&Header::new(Algorithm::HS256), &claims, &signer.encoding).unwrap()
            ));
        }
        assert!(
            !signer.accepts(
                &encode(&Header::new(Algorithm::HS384), &valid, &signer.encoding).unwrap()
            )
        );
        let missing = serde_json::json!({"exp": now + SESSION_SECONDS});
        assert!(!signer.accepts(&encode(&Header::default(), &missing, &signer.encoding).unwrap()));
    }

    #[test]
    fn requires_a_full_length_hexadecimal_key() {
        for key in [
            "",
            "short",
            &"a".repeat(63),
            &"z".repeat(64),
            &format!("{KEY}\n"),
        ] {
            assert!(SessionSigner::new(key).is_err());
        }
    }
}
