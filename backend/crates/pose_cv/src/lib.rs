use pose_core::{CameraIntrinsics, Correspondence, Pose};

#[derive(Debug, Clone, PartialEq)]
pub enum PoseEstimationError {
    NotEnoughCorrespondences { provided: usize, required: usize },

    EstimationFailed,
}

pub fn solve_pnp(
    _camera: &CameraIntrinsics,
    correspondences: &[Correspondence],
) -> Result<Pose, PoseEstimationError> {
    const MIN_CORRESPONDENCES: usize = 4;

    if correspondences.len() < MIN_CORRESPONDENCES {
        return Err(PoseEstimationError::NotEnoughCorrespondences {
            provided: correspondences.len(),
            required: MIN_CORRESPONDENCES,
        });
    }

    Err(PoseEstimationError::EstimationFailed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pose_core::{Point2, Point3};

    fn dummy_camera() -> CameraIntrinsics {
        CameraIntrinsics {
            fx: 1000.0,
            fy: 1000.0,
            cx: 320.0,
            cy: 240.0,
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

        assert_eq!(
            result,
            Err(PoseEstimationError::NotEnoughCorrespondences {
                provided: 3,
                required: 4,
            },),
        );
    }

    #[test]
    fn solve_pnp_reaches_estimator_with_four_points() {
        let camera = dummy_camera();

        let correspondences = vec![
            dummy_correspondence(),
            dummy_correspondence(),
            dummy_correspondence(),
            dummy_correspondence(),
        ];

        let result = solve_pnp(&camera, &correspondences);

        assert_eq!(result, Err(PoseEstimationError::EstimationFailed,),);
    }
}
