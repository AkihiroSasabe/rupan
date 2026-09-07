use axum::{
    Json, Router,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use pose_core::{Camera, Correspondence, Pose, ReprojectionError};
use pose_cv::{PoseEstimationError, solve_pnp};
use serde::{Deserialize, Serialize};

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
    Json(request): Json<SolvePnpRequest>,
) -> Result<Json<SolvePnpResponse>, ApiError> {
    let estimated_result = solve_pnp(&request.camera, &request.correspondences)?;

    Ok(Json(SolvePnpResponse {
        pose: estimated_result.pose,
        reprojection_error: estimated_result.reprojection_error,
    }))
}

// API error
#[derive(Debug)]
enum ApiError {
    PoseEstimation(PoseEstimationError),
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

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/api/v1/health", get(health_handler))
        .route("/api/v1/pnp", post(solve_pnp_handler));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000")
        .await
        .unwrap();

    println!("Server running at http://127.0.0.1:3000");

    axum::serve(listener, app).await.unwrap();
}
