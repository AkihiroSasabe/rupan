mod config;
mod protection;
mod session;

use std::{io, sync::Arc};

use axum::{
    Extension, Json, Router,
    extract::DefaultBodyLimit,
    http::{
        HeaderValue, Method, StatusCode,
        header::{AUTHORIZATION, CONTENT_TYPE},
    },
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use pose_core::{Camera, Correspondence, Pose, ReprojectionError};
use pose_cv::{PoseEstimationError, solve_pnp};
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;

use config::ServerConfig;
use protection::{ApiProtection, ComputePermit, TOKEN_HEADER};

// GET /api/v1/health
#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
}

async fn health_handler() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok" })
}

// POST /api/v1/pnp
#[derive(Debug, Deserialize)]
struct SolvePnpRequest {
    camera: Camera,
    correspondences: Vec<Correspondence>,
}

#[derive(Debug, Serialize)]
struct SolvePnpResponse {
    pose: Pose,
    reprojection_error: ReprojectionError,
}

async fn solve_pnp_handler(
    Extension(permit): Extension<ComputePermit>,
    Json(request): Json<SolvePnpRequest>,
) -> Result<Json<SolvePnpResponse>, ApiError> {
    validate_pnp_input(&request)?;
    // OpenCVの同期計算で、HTTP通信を処理する非同期スレッドを塞がない。
    let estimated_result = tokio::task::spawn_blocking(move || {
        let result = solve_pnp(&request.camera, &request.correspondences);
        drop(permit);
        result
    })
    .await
    .map_err(|_| ApiError::ComputeFailed)??;

    Ok(Json(SolvePnpResponse {
        pose: estimated_result.pose,
        reprojection_error: estimated_result.reprojection_error,
    }))
}

fn validate_pnp_input(request: &SolvePnpRequest) -> Result<(), ApiError> {
    if request.correspondences.len() > 256 {
        return Err(ApiError::InvalidInput(
            "At most 256 correspondences are allowed.",
        ));
    }
    let camera = request.camera;
    let intrinsics = camera.intrinsics;
    let distortion = camera.distortion;
    let camera_values = [
        intrinsics.fx,
        intrinsics.fy,
        intrinsics.cx,
        intrinsics.cy,
        distortion.k1,
        distortion.k2,
        distortion.p1,
        distortion.p2,
        distortion.k3,
    ];
    if camera.image_size.width == 0
        || camera.image_size.height == 0
        || intrinsics.fx <= 0.0
        || intrinsics.fy <= 0.0
        || camera_values
            .iter()
            .any(|value| !value.is_finite() || value.abs() > 1e12)
        || request.correspondences.iter().any(|point| {
            [
                point.image_point.x,
                point.image_point.y,
                point.object_point.x,
                point.object_point.y,
                point.object_point.z,
            ]
            .iter()
            .any(|value| !value.is_finite() || value.abs() > 1e12)
        })
    {
        return Err(ApiError::InvalidInput(
            "Camera parameters and points must contain valid, finite values.",
        ));
    }
    Ok(())
}

// API error
#[derive(Debug)]
enum ApiError {
    PoseEstimation(PoseEstimationError),
    InvalidInput(&'static str),
    ComputeFailed,
}

impl From<PoseEstimationError> for ApiError {
    fn from(error: PoseEstimationError) -> Self {
        Self::PoseEstimation(error)
    }
}

#[derive(Serialize)]
struct ErrorResponse {
    error: String,
}

// IntoResponse は、Rust の値を HTTP レスポンスへ変換するための Axum の仕組み
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        // ApiError を HTTP Response に変換する処理
        match self {
            ApiError::InvalidInput(message) => (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: message.to_owned(),
                }),
            )
                .into_response(),
            ApiError::ComputeFailed => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Pose computation failed.".to_owned(),
                }),
            )
                .into_response(),
            // 2D-3D対応点の個数が不足した場合のエラー
            ApiError::PoseEstimation(PoseEstimationError::NotEnoughCorrespondences {
                provided,
                required,
            }) => {
                let body = ErrorResponse {
                    error: format!(
                        "not enough correspondences: provided {provided}, required {required}"
                    ),
                };

                // タプル (StatusCode, Json(body)) にも Axum があらかじめ IntoResponse を実装している。
                (StatusCode::BAD_REQUEST, Json(body)).into_response()
            }
            // 姿勢推定が失敗した場合のエラー
            ApiError::PoseEstimation(PoseEstimationError::EstimationFailed) => {
                let body = ErrorResponse {
                    error: "pose estimation failed".to_string(),
                };

                (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response()
            }

            // 全候補がカメラ背面にある場合は、物理的に使えない姿勢として扱う。
            ApiError::PoseEstimation(PoseEstimationError::NoForwardFacingSolution) => {
                let body = ErrorResponse {
                    error: "no physically valid pose: every PnP candidate has at least one correspondence behind the camera"
                        .to_string(),
                };

                (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response()
            }

            // OpenCV内部エラー
            ApiError::PoseEstimation(PoseEstimationError::OpenCv(error)) => {
                // OpenCV内部エラーの詳細は、サーバー側へ出力 (Frontendには詳細を晒さない)
                eprintln!("OpenCV error: {error:?}");

                let body = ErrorResponse {
                    error: "internal pose estimation error".to_string(),
                };

                (StatusCode::INTERNAL_SERVER_ERROR, Json(body)).into_response()
            }
        }
    }
}

fn create_app(allowed_origin: Option<HeaderValue>, protection: Arc<ApiProtection>) -> Router {
    let app = Router::new()
        .route(
            "/api/v1/health",
            get(health_handler).route_layer(middleware::from_fn_with_state(
                protection.clone(),
                protection::protect_health,
            )),
        )
        .route(
            "/api/v1/session",
            post(protection::create_session).with_state(protection.clone()),
        )
        .route(
            "/api/v1/pnp",
            post(solve_pnp_handler)
                .layer(DefaultBodyLimit::max(64 * 1024))
                .route_layer(middleware::from_fn_with_state(
                    protection,
                    protection::protect_pnp,
                )),
        );

    // ローカルではViteのAPI転送を使うため、未設定ならCORSは追加しない。
    match allowed_origin {
        Some(origin) => app.layer(
            CorsLayer::new()
                .allow_origin([origin])
                .allow_methods([Method::GET, Method::POST])
                .allow_headers([CONTENT_TYPE, TOKEN_HEADER, AUTHORIZATION]),
        ),
        None => app,
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = ServerConfig::from_env()
        .map_err(|message| io::Error::new(io::ErrorKind::InvalidInput, message))?;
    let protection = ApiProtection::new(config.turnstile)?;
    let app = create_app(config.allowed_origin, protection);
    let listener = tokio::net::TcpListener::bind(config.address).await?;

    println!("Server listening on {}", listener.local_addr()?);

    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{Body, to_bytes},
        http::{Request, header},
    };
    use tower::ServiceExt;

    // テストでアクセスを許可する送信元。
    const ALLOWED_ORIGIN: &str = "https://rupan.pages.dev";

    fn app_with_cors() -> Router {
        create_app(
            Some(HeaderValue::from_static(ALLOWED_ORIGIN)),
            ApiProtection::new(None).unwrap(),
        )
    }

    // ブラウザが POST の前に送る、CORS の事前確認リクエスト (OPTIONS) を作る。
    fn preflight(origin: &str) -> Request<Body> {
        Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/v1/pnp")
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
            .header(
                header::ACCESS_CONTROL_REQUEST_HEADERS,
                "content-type,x-turnstile-token,authorization",
            )
            .body(Body::empty())
            .unwrap()
    }

    #[tokio::test]
    async fn health_remains_available_without_cors_configuration() {
        // CORS の設定がなくてもヘルスチェックに応答できる。
        // oneshot はサーバーを起動せず、リクエストをアプリに送る。
        let response = create_app(None, ApiProtection::new(None).unwrap())
            .oneshot(
                Request::builder()
                    .uri("/api/v1/health")
                    .header(header::ORIGIN, "http://localhost:5173")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        // CORS を設定していないので、許可ヘッダーは付かない。
        assert!(
            !response
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        );
        let body = to_bytes(response.into_body(), 1024).await.unwrap();
        assert_eq!(body.as_ref(), br#"{"status":"ok"}"#);
    }

    #[tokio::test]
    async fn allows_json_post_preflight_from_configured_origin() {
        // 許可した送信元に、利用可能なメソッドとヘッダーを返す。
        let response = app_with_cors()
            .oneshot(preflight(ALLOWED_ORIGIN))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            ALLOWED_ORIGIN
        );
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_METHODS],
            "GET,POST"
        );
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_HEADERS],
            "content-type,x-turnstile-token,authorization"
        );
    }

    #[tokio::test]
    async fn does_not_allow_a_different_origin() {
        // 別の送信元には、アクセスを許可するヘッダーを返さない。
        let response = app_with_cors()
            .oneshot(preflight("https://other.pages.dev"))
            .await
            .unwrap();
        assert!(
            !response
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        );
    }

    #[tokio::test]
    async fn keeps_cors_headers_on_api_validation_errors() {
        // 不正な入力でエラーになっても、許可した送信元に結果を返せる。
        let response = app_with_cors()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/pnp")
                    .header(header::ORIGIN, ALLOWED_ORIGIN)
                    .header(CONTENT_TYPE, "application/json")
                    .body(Body::from("{}"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            ALLOWED_ORIGIN
        );
    }
}
