use opencv::{
    calib3d,
    core::{self, Mat, Point2d, Point3d, Vector},
    prelude::*,
};
use pose_core::{Camera, Correspondence, Pose, PoseEstimationResult, ReprojectionError};

#[derive(Debug)]
pub enum PoseEstimationError {
    NotEnoughCorrespondences { provided: usize, required: usize },
    OpenCv(opencv::Error),
    EstimationFailed,
}
impl From<opencv::Error> for PoseEstimationError {
    fn from(error: opencv::Error) -> Self {
        Self::OpenCv(error)
    }
}

pub fn solve_pnp(
    camera: &Camera,
    correspondences: &[Correspondence],
) -> Result<PoseEstimationResult, PoseEstimationError> {
    const MIN_CORRESPONDENCES: usize = 4;

    if correspondences.len() < MIN_CORRESPONDENCES {
        return Err(PoseEstimationError::NotEnoughCorrespondences {
            provided: correspondences.len(),
            required: MIN_CORRESPONDENCES,
        });
    }

    let mut image_points = Vector::<Point2d>::new();
    let mut object_points = Vector::<Point3d>::new();
    for correspondence in correspondences {
        image_points.push(Point2d::new(
            correspondence.image_point.x,
            correspondence.image_point.y,
        ));
        object_points.push(Point3d::new(
            correspondence.object_point.x,
            correspondence.object_point.y,
            correspondence.object_point.z,
        ));
    }

    let camera_matrix = Mat::from_slice_2d(&[
        [camera.intrinsics.fx, 0.0, camera.intrinsics.cx],
        [0.0, camera.intrinsics.fy, camera.intrinsics.cy],
        [0.0, 0.0, 1.0],
    ])?;

    // まだ、CameraIntrinsicsに歪み係数を持たせていない
    // k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0
    // let dist_coeffs = Mat::zeros(5, 1, core::CV_64F)?.to_mat()?;
    let dist_coeffs = Mat::from_slice_2d(&[
        [camera.distortion.k1],
        [camera.distortion.k2],
        [camera.distortion.p1],
        [camera.distortion.p2],
        [camera.distortion.k3],
    ])?;

    let mut rvec = Mat::default(); // Rodrigues rotation vector
    let mut tvec = Mat::default();

    let success = calib3d::solve_pnp(
        &object_points,
        &image_points,
        &camera_matrix,
        &dist_coeffs,
        &mut rvec,
        &mut tvec,
        false,
        calib3d::SOLVEPNP_ITERATIVE,
    )?;

    if !success {
        return Err(PoseEstimationError::EstimationFailed);
    }

    let mut rotation_matrix = Mat::default();
    calib3d::rodrigues(&rvec, &mut rotation_matrix, &mut core::no_array())?;

    // OpenCV MatからRust配列へ変換
    let rotation = [
        [
            *rotation_matrix.at_2d::<f64>(0, 0)?,
            *rotation_matrix.at_2d::<f64>(0, 1)?,
            *rotation_matrix.at_2d::<f64>(0, 2)?,
        ],
        [
            *rotation_matrix.at_2d::<f64>(1, 0)?,
            *rotation_matrix.at_2d::<f64>(1, 1)?,
            *rotation_matrix.at_2d::<f64>(1, 2)?,
        ],
        [
            *rotation_matrix.at_2d::<f64>(2, 0)?,
            *rotation_matrix.at_2d::<f64>(2, 1)?,
            *rotation_matrix.at_2d::<f64>(2, 2)?,
        ],
    ];

    let translation = [
        *tvec.at_2d::<f64>(0, 0)?,
        *tvec.at_2d::<f64>(1, 0)?,
        *tvec.at_2d::<f64>(2, 0)?,
    ];

    // PnPの推定姿勢で3D点を再投影
    let mut projected_points = Vector::<Point2d>::new();
    calib3d::project_points_def(
        &object_points,
        &rvec,
        &tvec,
        &camera_matrix,
        &dist_coeffs,
        &mut projected_points,
    )?;

    // 各点の再投影誤差 (pixel単位) を計算
    let mut per_point_errors = Vec::with_capacity(correspondences.len());
    for i in 0..correspondences.len() {
        let observed = image_points.get(i)?;
        let projected = projected_points.get(i)?;
        let dx = observed.x - projected.x;
        let dy = observed.y - projected.y;
        let error = (dx * dx + dy * dy).sqrt();
        per_point_errors.push(error);
    }

    let mean_error = per_point_errors.iter().sum::<f64>() / per_point_errors.len() as f64;
    // RMSEは大きな外れ値にMeanより敏感なので、PnPの品質を見る値として便利
    let mean_squared_error = per_point_errors
        .iter()
        .map(|error| error * error)
        .sum::<f64>()
        / per_point_errors.len() as f64;
    let rmse = mean_squared_error.sqrt();

    let pose = Pose {
        rotation_matrix: rotation,
        translation: translation,
    };

    let reprojection_error = ReprojectionError {
        mean_px: mean_error,
        rmse_px: rmse,
        per_point_px: per_point_errors,
    };

    return Ok(PoseEstimationResult {
        pose,
        reprojection_error,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use pose_core::{CameraIntrinsics, DistortionCoefficients, ImageSize, Point2, Point3};

    fn dummy_camera() -> Camera {
        Camera {
            // Intel RealSense D415 nominal FOV at 1280x720: H=69.4°, V=42.5°.
            // f = image_size / (2 * tan(FOV / 2)).
            intrinsics: CameraIntrinsics {
                fx: 924.3,
                fy: 925.1,
                cx: 640.0,
                cy: 360.0,
            },
            image_size: ImageSize {
                width: 1280,
                height: 720,
            },
            distortion: DistortionCoefficients {
                k1: 0.0,
                k2: 0.0,
                p1: 0.0,
                p2: 0.0,
                k3: 0.0,
            },
        }
    }

    fn dummy_correspondence() -> Correspondence {
        Correspondence {
            image_point: Point2 { x: 100.0, y: 100.0 },

            object_point: Point3 {
                x: 0.0,
                y: 0.0,
                z: 0.0,
            },
        }
    }

    #[test]
    fn solve_pnp_rejects_too_few_correspondences() {
        let camera = dummy_camera();

        let correspondences = vec![
            dummy_correspondence(),
            dummy_correspondence(),
            dummy_correspondence(),
        ];

        let result = solve_pnp(&camera, &correspondences);

        match result {
            Err(PoseEstimationError::NotEnoughCorrespondences { provided, required }) => {
                assert_eq!(provided, 3);
                assert_eq!(required, 4);
            }
            _ => panic!("expected NotEnoughCorrespondences"),
        }
    }

    // 行列同士の積を計算する関数
    fn multiply_matrices(mat0: &[[f64; 3]; 3], mat1: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
        let mut product = [[0.0; 3]; 3];
        for row in 0..3 {
            for column in 0..3 {
                for index in 0..3 {
                    product[row][column] += mat0[row][index] * mat1[index][column];
                }
            }
        }
        return product;
    }

    // 行列とベクトルの積を計算する関数
    fn multiply_matrix_vector(matrix: &[[f64; 3]; 3], vector: &[f64; 3]) -> [f64; 3] {
        let mut product = [0.0; 3];
        for row in 0..3 {
            for index in 0..3 {
                product[row] += matrix[row][index] * vector[index];
            }
        }
        return product;
    }

    // ベクトル同士の和を計算する関数
    fn add_vectors(vec0: &[f64; 3], vec1: &[f64; 3]) -> [f64; 3] {
        let mut sum = [0.0; 3];
        for i in 0..3 {
            sum[i] = vec0[i] + vec1[i];
        }
        return sum;
    }

    // 回転と平行移動による座標変換を行う関数
    fn transform_point(rotation: &[[f64; 3]; 3], translation: &[f64; 3], point: &Point3) -> Point3 {
        let point_3d = [point.x, point.y, point.z];
        let mut transformed_point_3d = multiply_matrix_vector(rotation, &point_3d);
        transformed_point_3d = add_vectors(&transformed_point_3d, translation);
        return Point3 {
            x: transformed_point_3d[0],
            y: transformed_point_3d[1],
            z: transformed_point_3d[2],
        };
    }

    // 3D点をカメラの画像平面に射影する関数
    fn project_point(camera: &Camera, point: &Point3) -> Point2 {
        // assert!(point.z > 0.0, "synthetic point must be in front of camera");

        Point2 {
            x: camera.intrinsics.fx * point.x / point.z + camera.intrinsics.cx,
            y: camera.intrinsics.fy * point.y / point.z + camera.intrinsics.cy,
        }
    }

    // 外因性のxyz順のオイラー角から、回転行列を生成する関数
    fn calc_rotation_matrix_from_euler_angles(roll: f64, pitch: f64, yaw: f64) -> [[f64; 3]; 3] {
        let rot_x = [
            [1.0, 0.0, 0.0],
            [0.0, roll.cos(), -roll.sin()],
            [0.0, roll.sin(), roll.cos()],
        ];
        let rot_y = [
            [pitch.cos(), 0.0, pitch.sin()],
            [0.0, 1.0, 0.0],
            [-pitch.sin(), 0.0, pitch.cos()],
        ];

        let rot_z = [
            [yaw.cos(), -yaw.sin(), 0.0],
            [yaw.sin(), yaw.cos(), 0.0],
            [0.0, 0.0, 1.0],
        ];
        let rot = multiply_matrices(&rot_z, &multiply_matrices(&rot_y, &rot_x));
        return rot;
    }

    fn assert_close(actual: f64, expected: f64, tolerance: f64) {
        assert!(
            (actual - expected).abs() < tolerance,
            "actual={actual}, expected={expected}, tolerance={tolerance}",
        );
    }

    #[test]
    fn solve_pnp_recovers_known_pose() {
        let camera = dummy_camera();

        // Ground-truth の rotation
        let roll = 10.0_f64.to_radians();
        let pitch = 15.0_f64.to_radians();
        let yaw = 20.0_f64.to_radians();
        let expected_rotation = calc_rotation_matrix_from_euler_angles(roll, pitch, yaw);

        // Ground-truth の translation (単位: メートル)
        // 撮影距離 30cm
        let expected_translation = [0.020, -0.040, 0.300];

        // 直方体の物体
        let x_size = 0.015;
        let y_size = 0.030;
        let z_size = 0.050;
        let mut object_points = vec![];
        for mask in 0..1 << 3 {
            for i in 0..3 {
                let x = if mask & 1 << 0 != 0 { x_size } else { -x_size } / 2.0;
                let y = if mask & 1 << 1 != 0 { y_size } else { -y_size } / 2.0;
                let z = if mask & 1 << 2 != 0 { z_size } else { -z_size } / 2.0;
                object_points.push(Point3 { x, y, z });
            }
        }

        // 完璧な 2D-3D 対応セットを生成
        let correspondences: Vec<Correspondence> = object_points
            .into_iter()
            .map(|object_point| {
                let transformed_point =
                    transform_point(&expected_rotation, &expected_translation, &object_point);
                let image_point = project_point(&camera, &transformed_point);
                Correspondence {
                    image_point,
                    object_point,
                }
            })
            .collect();

        // pnpのアルゴリズムによる、推定姿勢を取得
        let estimated_result =
            solve_pnp(&camera, &correspondences).expect("solve_pnp should succeed");
        let estimated_pose = &estimated_result.pose;

        // rotation matrix の確認
        const TOLERANCE: f64 = 1e-4;
        for row in 0..3 {
            for col in 0..3 {
                assert_close(
                    estimated_pose.rotation_matrix[row][col],
                    expected_rotation[row][col],
                    TOLERANCE,
                );
            }
        }
        // translation の確認
        for i in 0..3 {
            assert_close(
                estimated_pose.translation[i],
                expected_translation[i],
                TOLERANCE,
            );
        }

        // 再投影誤差 の確認
        assert!(
            estimated_result.reprojection_error.rmse_px < TOLERANCE,
            "Reprojection RMSE too large: {}",
            estimated_result.reprojection_error.rmse_px,
        );

        assert_eq!(
            estimated_result.reprojection_error.per_point_px.len(),
            correspondences.len()
        );
    }
}
