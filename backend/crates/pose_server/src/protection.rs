use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{Request, State},
    http::{
        HeaderName, StatusCode,
        header::{AUTHORIZATION, CACHE_CONTROL, RETRY_AFTER},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::{ErrorResponse, session::SessionSigner};

pub const TOKEN_HEADER: HeaderName = HeaderName::from_static("x-turnstile-token");
const VERIFY_URL: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN_TTL: Duration = Duration::from_secs(300);
pub type ComputePermit = Arc<OwnedSemaphorePermit>;

// 秘密キーをログへ出さないよう、Debugは実装しない。
pub struct TurnstileConfig {
    secret: String,
    hostname: String,
    sessions: SessionSigner,
}

impl TurnstileConfig {
    pub fn from_values(
        secret: Option<String>,
        hostname: Option<String>,
        session_key: Option<String>,
        cloud_run: bool,
    ) -> Result<Option<Self>, String> {
        match (secret, hostname, session_key) {
            (None, None, None) if !cloud_run => Ok(None),
            (Some(secret), Some(hostname), Some(session_key)) => {
                if secret.is_empty() || secret.chars().any(char::is_whitespace) {
                    return Err("TURNSTILE_SECRET_KEYには空白のない秘密キーを設定してください".into());
                }
                let authority = hostname.parse::<axum::http::uri::Authority>()
                    .map_err(|_| "TURNSTILE_EXPECTED_HOSTNAMEにはホスト名だけを設定してください")?;
                if authority.host() != hostname || hostname.contains(['*', '@', ':']) {
                    return Err("TURNSTILE_EXPECTED_HOSTNAMEにはスキーム・ポート・パスのないホスト名を設定してください".into());
                }
                if cloud_run && ["1x000000", "2x000000", "3x000000"].iter().any(|prefix| secret.starts_with(prefix)) {
                    return Err("Cloud RunではTurnstileのテスト用秘密キーを使用できません".into());
                }
                Ok(Some(Self { secret, hostname, sessions: SessionSigner::new(&session_key)? }))
            }
            _ => Err("TURNSTILE_SECRET_KEY・TURNSTILE_EXPECTED_HOSTNAME・SESSION_SIGNING_KEYをすべて設定してください（Cloud Runでは必須です）".into()),
        }
    }
}

pub struct ApiProtection {
    verifier: Option<TurnstileVerifier>,
    sessions: Option<SessionSigner>,
    session_rate: Mutex<TokenBucket>,
    verifications: Arc<Semaphore>,
    pnp_rate: Mutex<TokenBucket>,
    health_rate: Mutex<TokenBucket>,
    used_tokens: Mutex<HashMap<String, Instant>>,
    computations: Arc<Semaphore>,
}

impl ApiProtection {
    pub fn new(config: Option<TurnstileConfig>) -> Result<Arc<Self>, reqwest::Error> {
        let sessions = config.as_ref().map(|config| config.sessions.clone());
        let verifier = config.map(TurnstileVerifier::new).transpose()?;
        Ok(Arc::new(Self {
            verifier,
            sessions,
            session_rate: Mutex::new(TokenBucket::new(5, Duration::from_secs(2))),
            verifications: Arc::new(Semaphore::new(2)),
            // 全利用者を合計した、1プロセスあたりの上限。IPヘッダーは信用しない。
            pnp_rate: Mutex::new(TokenBucket::new(5, Duration::from_secs(2))),
            health_rate: Mutex::new(TokenBucket::new(10, Duration::from_millis(500))),
            used_tokens: Mutex::new(HashMap::new()),
            computations: Arc::new(Semaphore::new(2)),
        }))
    }
}

struct TokenBucket {
    tokens: f64,
    capacity: f64,
    refill: Duration,
    updated: Instant,
}

impl TokenBucket {
    fn new(capacity: u32, refill: Duration) -> Self {
        Self {
            tokens: capacity as f64,
            capacity: capacity as f64,
            refill,
            updated: Instant::now(),
        }
    }

    fn take(&mut self, now: Instant) -> bool {
        self.tokens = (self.tokens
            + now.duration_since(self.updated).as_secs_f64() / self.refill.as_secs_f64())
        .min(self.capacity);
        self.updated = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

pub async fn protect_health(
    State(state): State<Arc<ApiProtection>>,
    request: Request,
    next: Next,
) -> Response {
    if state.verifier.is_some() && !state.health_rate.lock().unwrap().take(Instant::now()) {
        return rate_limited();
    }
    next.run(request).await
}

// Turnstileはセッション発行時だけ検証する。計算用の制限とは別の枠を使う。
pub async fn create_session(State(state): State<Arc<ApiProtection>>, request: Request) -> Response {
    let Some(verifier) = &state.verifier else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Human verification is not configured.",
        );
    };
    if !state.session_rate.lock().unwrap().take(Instant::now()) {
        return rate_limited();
    }
    let Ok(_permit) = state.verifications.clone().try_acquire_owned() else {
        return rate_limited();
    };
    let token = request
        .headers()
        .get(&TOKEN_HEADER)
        .and_then(|value| value.to_str().ok());
    let Some(token) = token.filter(|token| !token.is_empty() && token.len() <= 2048) else {
        return error(
            StatusCode::FORBIDDEN,
            "Human verification is required. Please verify access again.",
        );
    };
    {
        // Siteverifyの重複検出が反映されるまでの間も、同じトークンを並行利用させない。
        // 発行頻度の制限により、保存件数も最大で約5分間分に抑えられる。
        let now = Instant::now();
        let mut used = state.used_tokens.lock().unwrap();
        used.retain(|_, time| now.duration_since(*time) < TOKEN_TTL);
        if used.contains_key(token) {
            return error(
                StatusCode::FORBIDDEN,
                "Human verification has already been used. Please verify access again.",
            );
        }
        used.insert(token.to_owned(), now);
    }
    match verifier.verify(token).await {
        Ok(true) => {}
        Ok(false) => {
            return error(
                StatusCode::FORBIDDEN,
                "Human verification failed. Please verify access again.",
            );
        }
        Err(()) => {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "Human verification is temporarily unavailable. Please try again later.",
            );
        }
    }
    match state.sessions.as_ref().unwrap().issue() {
        Ok(session) => ([(CACHE_CONTROL, "no-store")], Json(session)).into_response(),
        Err(_) => error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not create an access session. Please try again.",
        ),
    }
}

pub async fn protect_pnp(
    State(state): State<Arc<ApiProtection>>,
    mut request: Request,
    next: Next,
) -> Response {
    if state.sessions.is_some() && !state.pnp_rate.lock().unwrap().take(Instant::now()) {
        return rate_limited();
    }
    if let Some(sessions) = &state.sessions {
        let token = request
            .headers()
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "));
        if !token.is_some_and(|token| token.len() <= 2048 && sessions.accepts(token)) {
            return error(
                StatusCode::UNAUTHORIZED,
                "Your access session has expired or is invalid. Please verify access again.",
            );
        }
    }
    let Ok(permit) = state.computations.clone().try_acquire_owned() else {
        return rate_limited();
    };
    // 計算スレッドもこの許可証を保持し、通信が切れても計算終了まで枠を返さない。
    request.extensions_mut().insert(Arc::new(permit));
    next.run(request).await
}

fn error(status: StatusCode, message: &str) -> Response {
    (
        status,
        Json(ErrorResponse {
            error: message.to_owned(),
        }),
    )
        .into_response()
}

fn rate_limited() -> Response {
    let mut response = error(
        StatusCode::TOO_MANY_REQUESTS,
        "The demo is busy. Please wait a few seconds and try again.",
    );
    response
        .headers_mut()
        .insert(RETRY_AFTER, "2".parse().unwrap());
    response
}

struct TurnstileVerifier {
    client: reqwest::Client,
    config: TurnstileConfig,
    endpoint: String,
}

#[derive(Deserialize)]
struct VerificationResponse {
    success: bool,
    hostname: Option<String>,
    action: Option<String>,
}

#[derive(Serialize)]
struct VerificationRequest<'a> {
    secret: &'a str,
    response: &'a str,
}

impl TurnstileVerifier {
    fn new(config: TurnstileConfig) -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(5))
            // 秘密キーを別ホストに転送しない。
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            client,
            config,
            endpoint: VERIFY_URL.to_owned(),
        })
    }

    async fn verify(&self, token: &str) -> Result<bool, ()> {
        let mut response = self
            .client
            .post(&self.endpoint)
            .json(&VerificationRequest {
                secret: &self.config.secret,
                response: token,
            })
            .send()
            .await
            .map_err(|_| ())?;
        if !response.status().is_success() {
            return Err(());
        }
        // 応答サイズも制限し、検証先の異常時にメモリを消費し続けない。
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
            if body.len() + chunk.len() > 16 * 1024 {
                return Err(());
            }
            body.extend_from_slice(&chunk);
        }
        let result: VerificationResponse = serde_json::from_slice(&body).map_err(|_| ())?;
        Ok(result.success
            && result.hostname.as_deref() == Some(self.config.hostname.as_str())
            && result.action.as_deref() == Some("session"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        body::{Body, to_bytes},
        http::{Request, header},
        routing::post,
    };
    use serde_json::{Value, json};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tower::ServiceExt;

    const ORIGIN: &str = "https://rupan.sasabe.workers.dev";
    const HOSTNAME: &str = "rupan.sasabe.workers.dev";
    const KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn cloud_run_requires_real_keys_and_a_hostname() {
        assert!(
            TurnstileConfig::from_values(None, None, None, false)
                .unwrap()
                .is_none()
        );
        assert!(TurnstileConfig::from_values(None, None, None, true).is_err());
        assert!(
            TurnstileConfig::from_values(Some("secret".into()), None, Some(KEY.into()), false)
                .is_err()
        );
        for secret in [
            "",
            " secret",
            "sec ret",
            "1x0000000000000000000000000000000AA",
        ] {
            assert!(
                TurnstileConfig::from_values(
                    Some(secret.into()),
                    Some(HOSTNAME.into()),
                    Some(KEY.into()),
                    true
                )
                .is_err()
            );
        }
        for hostname in [
            "",
            "https://example.com",
            "example.com/",
            "example.com:443",
            "*.example.com",
            "user@example.com",
        ] {
            assert!(
                TurnstileConfig::from_values(
                    Some("secret".into()),
                    Some(hostname.into()),
                    Some(KEY.into()),
                    true
                )
                .is_err()
            );
        }
        assert!(
            TurnstileConfig::from_values(
                Some("secret".into()),
                Some(HOSTNAME.into()),
                Some(KEY.into()),
                true
            )
            .unwrap()
            .is_some()
        );
    }

    #[test]
    fn rate_limit_refills_gradually_and_does_not_accumulate_unbounded_credit() {
        let mut bucket = TokenBucket::new(2, Duration::from_secs(2));
        let now = bucket.updated;
        assert!(bucket.take(now));
        assert!(bucket.take(now));
        assert!(!bucket.take(now));
        assert!(!bucket.take(now + Duration::from_secs(1)));
        assert!(bucket.take(now + Duration::from_secs(2)));
        assert!(!bucket.take(now + Duration::from_secs(2)));
        assert!(bucket.take(now + Duration::from_secs(60)));
        assert!(bucket.take(now + Duration::from_secs(60)));
        assert!(!bucket.take(now + Duration::from_secs(60)));
    }

    struct MockVerification {
        protection: Arc<ApiProtection>,
        calls: Arc<AtomicUsize>,
        task: tokio::task::JoinHandle<()>,
    }

    impl Drop for MockVerification {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    impl MockVerification {
        async fn new(status: StatusCode, body: &str, delay: Duration) -> Self {
            let calls = Arc::new(AtomicUsize::new(0));
            let handler_calls = calls.clone();
            let body = body.to_owned();
            // 本物の秘密キーもCloudflareへの通信も使わず、HTTP検証の失敗も再現する。
            let app = Router::new().route(
                "/",
                post(move |Json(request): Json<Value>| {
                    let calls = handler_calls.clone();
                    let body = body.clone();
                    async move {
                        assert_eq!(request["secret"], "test-secret");
                        assert!(request["response"].as_str().is_some());
                        calls.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(delay).await;
                        (status, body)
                    }
                }),
            );
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let task = tokio::spawn(async move {
                axum::serve(listener, app).await.unwrap();
            });
            let config = TurnstileConfig::from_values(
                Some("test-secret".into()),
                Some(HOSTNAME.into()),
                Some(KEY.into()),
                false,
            )
            .unwrap();
            let mut protection = ApiProtection::new(config).unwrap();
            Arc::get_mut(&mut protection)
                .unwrap()
                .verifier
                .as_mut()
                .unwrap()
                .endpoint = format!("http://{address}/");
            Self {
                protection,
                calls,
                task,
            }
        }

        fn app(&self) -> Router {
            crate::create_app(Some(ORIGIN.parse().unwrap()), self.protection.clone())
        }
    }

    fn success() -> String {
        json!({"success": true, "hostname": HOSTNAME, "action": "session"}).to_string()
    }

    fn pnp_input() -> Value {
        let points = [
            [-1.0, -1.0, 0.0],
            [1.0, -1.0, 0.0],
            [1.0, 1.0, 0.0],
            [-1.0, 1.0, 0.0],
            [-1.0, 0.0, 1.0],
            [1.0, 0.0, 2.0],
        ];
        json!({
            "camera": {
                "intrinsics": {"fx":800.0,"fy":800.0,"cx":320.0,"cy":240.0},
                "image_size": {"width":640,"height":480},
                "distortion": {"k1":0.0,"k2":0.0,"p1":0.0,"p2":0.0,"k3":0.0}
            },
            "correspondences": points.iter().map(|[x,y,z]| json!({
                "image_point": {"x":800.0*x/(z+10.0)+320.0, "y":800.0*y/(z+10.0)+240.0},
                "object_point": {"x":x,"y":y,"z":z}
            })).collect::<Vec<_>>()
        })
    }

    fn request(token: Option<&str>, body: String) -> Request<Body> {
        let mut request = Request::builder()
            .method("POST")
            .uri("/api/v1/session")
            .header(header::ORIGIN, ORIGIN)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            request = request.header(TOKEN_HEADER, token);
        }
        request.body(Body::from(body)).unwrap()
    }

    fn pnp_request(token: Option<&str>, body: String) -> Request<Body> {
        let mut request = request(None, body);
        *request.uri_mut() = "/api/v1/pnp".parse().unwrap();
        if let Some(token) = token {
            request
                .headers_mut()
                .insert(AUTHORIZATION, format!("Bearer {token}").parse().unwrap());
        }
        request
    }

    #[tokio::test]
    async fn missing_token_is_rejected_with_cors_before_calling_siteverify() {
        let mock = MockVerification::new(StatusCode::OK, &success(), Duration::ZERO).await;
        let response = mock
            .app()
            .oneshot(request(None, pnp_input().to_string()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            ORIGIN
        );
        assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
        assert!(
            to_bytes(response.into_body(), 4096)
                .await
                .unwrap()
                .windows(11)
                .any(|part| part == b"Human verif")
        );
    }

    #[tokio::test]
    async fn one_verification_allows_repeated_real_pnp_but_not_turnstile_reuse() {
        let mock = MockVerification::new(StatusCode::OK, &success(), Duration::ZERO).await;
        let response = mock
            .app()
            .oneshot(request(Some("single-use-token"), String::new()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CACHE_CONTROL], "no-store");
        let session: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap()).unwrap();
        let token = session["token"].as_str().unwrap();
        for _ in 0..3 {
            let response = mock
                .app()
                .oneshot(pnp_request(Some(token), pnp_input().to_string()))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let body: Value =
                serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap())
                    .unwrap();
            assert!(body["reprojection_error"]["rmse_px"].as_f64().unwrap() < 1e-6);
        }
        let repeated = mock
            .app()
            .oneshot(request(Some("single-use-token"), String::new()))
            .await
            .unwrap();
        assert_eq!(repeated.status(), StatusCode::FORBIDDEN);
        assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn pnp_rejects_missing_or_forged_sessions_without_siteverify() {
        let mock = MockVerification::new(StatusCode::OK, &success(), Duration::ZERO).await;
        for token in [None, Some("forged-token")] {
            let response = mock
                .app()
                .oneshot(pnp_request(token, pnp_input().to_string()))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(
                response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
                ORIGIN
            );
        }
        assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn sessions_keep_pnp_rate_and_concurrency_limits() {
        let mock = MockVerification::new(StatusCode::OK, &success(), Duration::ZERO).await;
        let token = mock
            .protection
            .sessions
            .as_ref()
            .unwrap()
            .issue()
            .unwrap()
            .token;
        // 通信切断後も計算が実行枠を保持する状況を再現する。
        let first = mock
            .protection
            .computations
            .clone()
            .acquire_owned()
            .await
            .unwrap();
        let second = mock
            .protection
            .computations
            .clone()
            .acquire_owned()
            .await
            .unwrap();
        let response = mock
            .app()
            .oneshot(pnp_request(Some(&token), pnp_input().to_string()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        drop((first, second));
        for _ in 0..4 {
            assert_eq!(
                mock.app()
                    .oneshot(pnp_request(Some(&token), pnp_input().to_string()))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::OK
            );
        }
        let response = mock
            .app()
            .oneshot(pnp_request(Some(&token), pnp_input().to_string()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[RETRY_AFTER], "2");
        assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn rejects_forged_tokens_wrong_hostname_and_wrong_action() {
        for body in [
            json!({"success":false}),
            json!({"success":true,"hostname":"other.example","action":"session"}),
            json!({"success":true,"hostname":HOSTNAME,"action":"login"}),
            json!({"success":true,"hostname":HOSTNAME}),
        ] {
            let mock =
                MockVerification::new(StatusCode::OK, &body.to_string(), Duration::ZERO).await;
            let response = mock
                .app()
                .oneshot(request(Some("forged-token"), pnp_input().to_string()))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
    }

    #[tokio::test]
    async fn verifier_errors_never_allow_computation() {
        for (status, body) in [
            (StatusCode::INTERNAL_SERVER_ERROR, success()),
            (StatusCode::OK, "invalid JSON".into()),
            (StatusCode::FOUND, success()),
        ] {
            let mock = MockVerification::new(status, &body, Duration::ZERO).await;
            let response = mock
                .app()
                .oneshot(request(Some("token"), pnp_input().to_string()))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        }
        let mut mock =
            MockVerification::new(StatusCode::OK, &success(), Duration::from_millis(100)).await;
        Arc::get_mut(&mut mock.protection)
            .unwrap()
            .verifier
            .as_mut()
            .unwrap()
            .client = reqwest::Client::builder()
            .timeout(Duration::from_millis(10))
            .build()
            .unwrap();
        let response = mock
            .app()
            .oneshot(request(Some("timeout-token"), pnp_input().to_string()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn rate_limit_rejects_before_outbound_verification_and_includes_retry_after() {
        let mock =
            MockVerification::new(StatusCode::OK, r#"{"success":false}"#, Duration::ZERO).await;
        for index in 0..5 {
            assert_eq!(
                mock.app()
                    .oneshot(request(Some(&format!("token-{index}")), "{}".into()))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::FORBIDDEN
            );
        }
        let response = mock
            .app()
            .oneshot(request(Some("token-6"), "{}".into()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[RETRY_AFTER], "2");
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            ORIGIN
        );
        assert_eq!(mock.calls.load(Ordering::SeqCst), 5);
    }

    #[tokio::test]
    async fn bounds_simultaneous_requests() {
        let mock =
            MockVerification::new(StatusCode::OK, &success(), Duration::from_millis(250)).await;
        let first = tokio::spawn(
            mock.app()
                .oneshot(request(Some("first"), pnp_input().to_string())),
        );
        let second = tokio::spawn(
            mock.app()
                .oneshot(request(Some("second"), pnp_input().to_string())),
        );
        tokio::time::timeout(Duration::from_secs(2), async {
            while mock.calls.load(Ordering::SeqCst) < 2 {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap();
        let response = mock
            .app()
            .oneshot(request(Some("third"), pnp_input().to_string()))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(mock.calls.load(Ordering::SeqCst), 2);
        assert_eq!(first.await.unwrap().unwrap().status(), StatusCode::OK);
        assert_eq!(second.await.unwrap().unwrap().status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn limits_health_checks_without_requiring_a_token() {
        let mock = MockVerification::new(StatusCode::OK, &success(), Duration::ZERO).await;
        for _ in 0..10 {
            let response = mock
                .app()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/health")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
        }
        let response = mock
            .app()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn limits_input_size_and_correspondence_count() {
        let app = crate::create_app(None, ApiProtection::new(None).unwrap());
        let response = app
            .clone()
            .oneshot(pnp_request(None, " ".repeat(64 * 1024 + 1)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
        let mut input = pnp_input();
        input["correspondences"] = json!(vec![input["correspondences"][0].clone(); 257]);
        assert_eq!(
            app.clone()
                .oneshot(pnp_request(None, input.to_string()))
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        input = pnp_input();
        input["camera"]["intrinsics"]["fx"] = json!(0);
        assert_eq!(
            app.clone()
                .oneshot(pnp_request(None, input.to_string()))
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        // ローカル開発では、キーなしでも従来どおり実際のPnP計算ができる。
        assert_eq!(
            app.oneshot(pnp_request(None, pnp_input().to_string()))
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );
    }
}
