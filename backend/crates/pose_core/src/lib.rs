use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point2 {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Correspondence {
    pub image_point: Point2,
    pub object_point: Point3,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CameraIntrinsics {
    pub fx: f64,
    pub fy: f64,
    pub cx: f64,
    pub cy: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ImageSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DistortionCoefficients {
    pub k1: f64,
    pub k2: f64,
    pub p1: f64,
    pub p2: f64,
    pub k3: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Camera {
    pub intrinsics: CameraIntrinsics,
    pub image_size: ImageSize,
    pub distortion: DistortionCoefficients,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pose {
    pub rotation_matrix: [[f64; 3]; 3],
    pub translation: [f64; 3],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReprojectionError {
    pub mean_px: f64,
    pub rmse_px: f64,
    pub per_point_px: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PoseEstimationResult {
    pub pose: Pose,
    pub reprojection_error: ReprojectionError,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn correspondence_can_be_serialized() {
        let correspondence = Correspondence {
            image_point: Point2 { x: 421.3, y: 182.7 },
            object_point: Point3 {
                x: 0.012,
                y: -0.034,
                z: 0.082,
            },
        };

        let json = serde_json::to_string(&correspondence).unwrap();

        assert!(json.contains("\"image_point\""));
        assert!(json.contains("\"object_point\""));
    }
}
