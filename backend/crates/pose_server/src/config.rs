use std::{env, net::IpAddr, net::SocketAddr};

use axum::http::{HeaderValue, Uri};

use crate::protection::TurnstileConfig;

pub struct ServerConfig {
    pub address: SocketAddr,
    pub allowed_origin: Option<HeaderValue>,
    pub turnstile: Option<TurnstileConfig>,
}

impl ServerConfig {
    pub fn from_env() -> Result<Self, String> {
        let host = read_env("HOST")?;
        let port = read_env("PORT")?;
        let allowed_origin = read_env("ALLOWED_ORIGIN")?;
        let mut config =
            Self::from_values(host.as_deref(), port.as_deref(), allowed_origin.as_deref())?;
        // K_SERVICEはCloud Runが自動設定する。公開用の環境では検証なしで起動させない。
        let cloud_run = read_env("K_SERVICE")?.is_some();
        config.turnstile = TurnstileConfig::from_values(
            read_env("TURNSTILE_SECRET_KEY")?,
            read_env("TURNSTILE_EXPECTED_HOSTNAME")?,
            read_env("SESSION_SIGNING_KEY")?,
            cloud_run,
        )?;
        if cloud_run && config.allowed_origin.is_none() {
            return Err("Cloud RunではALLOWED_ORIGINを設定してください".to_owned());
        }
        Ok(config)
    }

    fn from_values(
        host: Option<&str>,
        port: Option<&str>,
        allowed_origin: Option<&str>,
    ) -> Result<Self, String> {
        // 未設定なら、これまでと同じローカル専用の待受を使う。
        let host = host
            .unwrap_or("127.0.0.1")
            .parse::<IpAddr>()
            .map_err(|_| "HOSTには有効なIPアドレスを指定してください".to_owned())?;
        let port = port
            .unwrap_or("3000")
            .parse::<u16>()
            .ok()
            .filter(|port| *port != 0)
            .ok_or_else(|| "PORTには1〜65535の整数を指定してください".to_owned())?;

        Ok(Self {
            address: SocketAddr::new(host, port),
            allowed_origin: allowed_origin.map(parse_origin).transpose()?,
            turnstile: None,
        })
    }
}

fn read_env(name: &str) -> Result<Option<String>, String> {
    match env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(env::VarError::NotUnicode(_)) => {
            Err(format!("{name}には有効なUnicode文字列を指定してください"))
        }
    }
}

fn parse_origin(origin: &str) -> Result<HeaderValue, String> {
    let invalid_origin = || {
        "ALLOWED_ORIGINにはhttp://またはhttps://で始まる単一のオリジンを指定してください（パス・末尾の/・ワイルドカードは指定できません）".to_owned()
    };
    let uri = origin.parse::<Uri>().map_err(|_| invalid_origin())?;
    let scheme = uri
        .scheme_str()
        .filter(|scheme| matches!(*scheme, "http" | "https"))
        .ok_or_else(invalid_origin)?;
    let authority = uri
        .authority()
        .filter(|authority| !authority.as_str().contains('@') && !authority.host().contains('*'))
        .ok_or_else(invalid_origin)?;

    // Originヘッダーにはパスがない。末尾の/などによる照合ミスも起動時に知らせる。
    if origin != format!("{scheme}://{authority}") {
        return Err(invalid_origin());
    }

    origin.parse::<HeaderValue>().map_err(|_| invalid_origin())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_preserve_local_development() {
        let config = ServerConfig::from_values(None, None, None).unwrap();
        assert_eq!(config.address, "127.0.0.1:3000".parse().unwrap());
        assert!(config.allowed_origin.is_none());
    }

    #[test]
    fn accepts_cloud_run_configuration() {
        let config = ServerConfig::from_values(
            Some("0.0.0.0"),
            Some("8080"),
            Some("https://rupan.pages.dev"),
        )
        .unwrap();
        assert_eq!(config.address, "0.0.0.0:8080".parse().unwrap());
        assert_eq!(config.allowed_origin.unwrap(), "https://rupan.pages.dev");
    }

    #[test]
    fn accepts_explicit_local_origin_and_ipv6_host() {
        let config =
            ServerConfig::from_values(Some("::1"), Some("3001"), Some("http://localhost:5173"))
                .unwrap();
        assert_eq!(config.address, "[::1]:3001".parse().unwrap());
        assert_eq!(config.allowed_origin.unwrap(), "http://localhost:5173");
    }

    #[test]
    fn rejects_invalid_listening_addresses() {
        for host in ["", "localhost", "0.0.0.0:8080", "invalid"] {
            assert!(ServerConfig::from_values(Some(host), None, None).is_err());
        }
        for port in ["", "0", "65536", "-1", "8080.5", "invalid"] {
            assert!(ServerConfig::from_values(None, Some(port), None).is_err());
        }
    }

    #[test]
    fn rejects_origins_that_cannot_match_a_browser_origin() {
        for origin in [
            "",
            "*",
            "null",
            "rupan.pages.dev",
            "ftp://rupan.pages.dev",
            "https://*.pages.dev",
            "https://rupan.pages.dev/",
            "https://rupan.pages.dev/path",
            "https://rupan.pages.dev?query=1",
            "https://rupan.pages.dev#fragment",
            "https://user:password@rupan.pages.dev",
            "https://one.pages.dev,https://two.pages.dev",
        ] {
            assert!(
                ServerConfig::from_values(None, None, Some(origin)).is_err(),
                "不正なオリジンが許可されました: {origin}"
            );
        }
    }
}
