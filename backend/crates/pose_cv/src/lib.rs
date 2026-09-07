use opencv::{
    calib3d,
    core::{self, Mat, Point2d, Point3d, Vector},
    prelude::*,
};
use pose_core::{Camera, Correspondence, Pose, PoseEstimationResult, ReprojectionError};

#[derive(Debug)]
pub enum PoseEstimationError {
    NotEnoughCorrespondences { provided: usize, required: usize },
    NoForwardFacingSolution,
    OpenCv(opencv::Error),
    EstimationFailed,
}
impl From<opencv::Error> for PoseEstimationError {
    fn from(error: opencv::Error) -> Self {
        Self::OpenCv(error)
    }
}

struct PnPCandidate {
    rvec: Mat,
    tvec: Mat,
    reprojection_error: ReprojectionError,
}

// 全対応点がカメラ前方にあるかを確認する関数。一点でも後方にある場合は false を返す。
fn check_all_points_are_in_front_of_camera(
    object_points: &Vector<Point3d>,
    rvec: &Mat,
    tvec: &Mat,
) -> Result<bool, PoseEstimationError> {
    let mut rotation_matrix = Mat::default();
    calib3d::rodrigues(rvec, &mut rotation_matrix, &mut core::no_array())?;
    let rotation_z = [
        *rotation_matrix.at_2d::<f64>(2, 0)?,
        *rotation_matrix.at_2d::<f64>(2, 1)?,
        *rotation_matrix.at_2d::<f64>(2, 2)?,
    ];
    let translation_z = *tvec.at_2d::<f64>(2, 0)?;

    for point in object_points.as_ref() {
        let depth = rotation_z[0] * point.x
            + rotation_z[1] * point.y
            + rotation_z[2] * point.z
            + translation_z;

        // OpenCV座標系では、正のZがカメラ前方を表す。
        if depth <= 0.0 {
            return Ok(false);
        }
    }

    Ok(true)
}

fn calculate_reprojection_error(
    object_points: &Vector<Point3d>,
    image_points: &Vector<Point2d>,
    camera_matrix: &Mat,
    dist_coeffs: &Mat,
    rvec: &Mat,
    tvec: &Mat,
) -> Result<ReprojectionError, PoseEstimationError> {
    // PnPの推定姿勢で3D点を再投影
    let mut projected_points = Vector::<Point2d>::new();
    calib3d::project_points_def(
        object_points,
        rvec,
        tvec,
        camera_matrix,
        dist_coeffs,
        &mut projected_points,
    )?;

    // 各点の再投影誤差 (pixel単位) を計算
    let mut per_point_errors = Vec::with_capacity(image_points.len());
    for index in 0..image_points.len() {
        let observed = image_points.get(index)?;
        let projected = projected_points.get(index)?;
        let dx = observed.x - projected.x;
        let dy = observed.y - projected.y;
        per_point_errors.push((dx * dx + dy * dy).sqrt());
    }

    let mean_px = per_point_errors.iter().sum::<f64>() / per_point_errors.len() as f64;
    // RMSEは大きな外れ値にMeanより敏感なので、PnPの品質を見る値として便利
    let rmse_px = (per_point_errors
        .iter()
        .map(|error| error * error)
        .sum::<f64>()
        / per_point_errors.len() as f64)
        .sqrt();

    Ok(ReprojectionError {
        mean_px,
        rmse_px,
        per_point_px: per_point_errors,
    })
}

fn pose_from_candidate(
    candidate: PnPCandidate,
) -> Result<PoseEstimationResult, PoseEstimationError> {
    let mut rotation_matrix = Mat::default();
    calib3d::rodrigues(&candidate.rvec, &mut rotation_matrix, &mut core::no_array())?;

    let pose = Pose {
        // OpenCV MatからRust配列へ変換
        rotation_matrix: [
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
        ],
        translation: [
            *candidate.tvec.at_2d::<f64>(0, 0)?,
            *candidate.tvec.at_2d::<f64>(1, 0)?,
            *candidate.tvec.at_2d::<f64>(2, 0)?,
        ],
    };

    Ok(PoseEstimationResult {
        pose,
        reprojection_error: candidate.reprojection_error,
    })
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

    /*
     * OpenCVのPnP関連APIとsolver flagの役割:
     *
     * - solve_pnp
     *   指定したsolver flagで一度だけ姿勢を求める基本API。
     *   外れ値の除外も、複数候補の取得も行わない。
     *
     * - solve_pnp_ransac
     *   対応点の一部を繰り返し抽出してsolve_pnpを実行し、
     *   再投影誤差が小さい内点の多い姿勢を選ぶAPI。
     *   誤対応に強い一方、このアプリのように6点程度しかない場合は、
     *   少数の対応点だけで誤った姿勢を採用する可能性がある。
     *
     * - solve_pnp_generic
     *   solverが返し得る全姿勢候補をrvecs/tvecsへ返すAPI。
     *   背面解を除外するには、候補を個別に確認できるこのAPIを使う。
     *
     * - solve_pnp_refine_vvs_def
     *   既存のrvec/tvecを初期値として、全対応点の再投影誤差を
     *   VVS（仮想視覚サーボ）で小さくする精密化API。
     *   単独で姿勢を求めるAPIではないため、前方解の選択後に使う。
     *   _defはOpenCV既定の反復回数・収束条件を使う版を表す。
     *
     * solver flag:
     *
     * - SOLVEPNP_ITERATIVE
     *   Levenberg-Marquardtで再投影誤差を反復最小化する。
     *   非共面点では初期解に最低6点必要で、局所解へ収束することがある。
     *
     * - SOLVEPNP_EPNP
     *   高速な代数的PnP solver。一般に初期姿勢を作る用途に向く。
     *
     * - SOLVEPNP_SQPNP
     *   少数点でも使える、再投影誤差に対して大域的最適解を求めるsolver。
     *   ただし誤対応や背面解を物理的に排除するものではないため、
     *   この後で全対応点のZc > 0を必ず検証する。
     *
     * このアプリでは、対応点数が6点程度で誤対応は利用者が確認する前提なので、
     * SQPnPで候補を作成し、前方解だけをVVSで精密化する。
     */
    let mut rvecs = Vector::<Mat>::new();
    let mut tvecs = Vector::<Mat>::new();
    let mut reprojection_errors = Mat::default();
    let no_array = core::no_array();

    let solution_count = calib3d::solve_pnp_generic(
        &object_points,
        &image_points,
        &camera_matrix,
        &dist_coeffs,
        &mut rvecs,
        &mut tvecs,
        false,
        calib3d::SolvePnPMethod::SOLVEPNP_SQPNP,
        &no_array,
        &no_array,
        &mut reprojection_errors,
    )?;

    if solution_count == 0 {
        // 解が一つも得られなかった場合は、姿勢推定失敗として扱う。
        return Err(PoseEstimationError::EstimationFailed);
    }

    let mut best_candidate: Option<PnPCandidate> = None;
    for index in 0..rvecs.len() {
        let mut rvec = rvecs.get(index)?;
        let mut tvec = tvecs.get(index)?;

        if !check_all_points_are_in_front_of_camera(&object_points, &rvec, &tvec)? {
            continue;
        }

        // SQPnPの前方解を初期値として、全対応点で姿勢を精密化する。
        calib3d::solve_pnp_refine_vvs_def(
            &object_points,
            &image_points,
            &camera_matrix,
            &dist_coeffs,
            &mut rvec,
            &mut tvec,
        )?;

        if !check_all_points_are_in_front_of_camera(&object_points, &rvec, &tvec)? {
            continue;
        }

        let reprojection_error = calculate_reprojection_error(
            &object_points,
            &image_points,
            &camera_matrix,
            &dist_coeffs,
            &rvec,
            &tvec,
        )?;
        let candidate = PnPCandidate {
            rvec,
            tvec,
            reprojection_error,
        };

        // 再投影誤差がより小さい場合は推定姿勢に更新
        if best_candidate.as_ref().is_none_or(|best| {
            candidate.reprojection_error.rmse_px < best.reprojection_error.rmse_px
        }) {
            best_candidate = Some(candidate);
        }
    }

    match best_candidate {
        Some(candidate) => pose_from_candidate(candidate),
        None => Err(PoseEstimationError::NoForwardFacingSolution),
    }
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
            for _ in 0..3 {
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

    #[test]
    fn solve_pnp_selects_a_front_facing_solution_for_itodd_correspondences() {
        let camera = Camera {
            intrinsics: CameraIntrinsics {
                fx: 2989.76,
                fy: 3001.13,
                cx: 632.842,
                cy: 489.313,
            },
            image_size: ImageSize {
                width: 1280,
                height: 960,
            },
            distortion: DistortionCoefficients {
                k1: 0.0,
                k2: 0.0,
                p1: 0.0,
                p2: 0.0,
                k3: 0.0,
            },
        };
        let correspondences = vec![
            Correspondence {
                image_point: Point2 { x: 423.0, y: 378.0 },
                object_point: Point3 {
                    x: -7.2100,
                    y: -0.0689,
                    z: 24.9189,
                },
            },
            Correspondence {
                image_point: Point2 { x: 443.0, y: 434.0 },
                object_point: Point3 {
                    x: 7.0599,
                    y: 0.0,
                    z: 24.7079,
                },
            },
            Correspondence {
                image_point: Point2 { x: 561.0, y: 329.0 },
                object_point: Point3 {
                    x: -7.2211,
                    y: 9.9748,
                    z: -9.9748,
                },
            },
            Correspondence {
                image_point: Point2 { x: 540.0, y: 400.0 },
                object_point: Point3 {
                    x: 7.3116,
                    y: 0.0,
                    z: 0.0112,
                },
            },
            Correspondence {
                image_point: Point2 { x: 617.0, y: 308.0 },
                object_point: Point3 {
                    x: -7.4629,
                    y: 9.8871,
                    z: -24.5220,
                },
            },
            Correspondence {
                image_point: Point2 { x: 638.0, y: 363.0 },
                object_point: Point3 {
                    x: 7.4921,
                    y: 9.8579,
                    z: -24.8401,
                },
            },
        ];

        let result = solve_pnp(&camera, &correspondences)
            .expect("the correspondence set should have a front-facing solution");

        assert!(
            result.reprojection_error.rmse_px < 3.0,
            "expected a low reprojection error, got {} px",
            result.reprojection_error.rmse_px
        );

        for correspondence in correspondences {
            let point = transform_point(
                &result.pose.rotation_matrix,
                &result.pose.translation,
                &correspondence.object_point,
            );
            assert!(
                point.z > 0.0,
                "expected a front-facing point, got z={}",
                point.z
            );
        }
    }
}
