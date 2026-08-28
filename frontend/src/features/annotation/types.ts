export type Point2 = {
  x: number;
  y: number;
};

export type Point3 = {
  x: number;
  y: number;
  z: number;
};

export type Correspondence = {
  id: number;
  imagePoint: Point2;
  objectPoint: Point3;
};

export type CameraIntrinsics = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
};

export type Pose = {
  rotationMatrix: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];

  translation: [number, number, number];
};

export type ReprojectionError = {
  meanPx: number;
  rmsePx: number;
  perPointPx: number[];
};

export type PoseEstimationResult = {
  pose: Pose;
  reprojectionError: ReprojectionError;
};
