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

// 対応点は共有CAD点のIDだけを保存し、3D座標を各インスタンスに複製しない。
export type CorrespondenceReference = {
  id: number;
  imagePoint: Point2;
  cadPointId: string;
};

export type LinkedCorrespondence = Correspondence & {
  cadPointId: string;
};

export type CadPoint = {
  id: string;
  cadModelId: string;
  cadModelUrl: string;
  objectPoint: Point3;
};

export type CadPointOption = CadPoint & {
  label: string;
  instanceCount: number;
};

export type CameraIntrinsics = {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
};

export type ImageSize = {
  width: number;
  height: number;
};

export type DistortionCoefficients = {
  k1: number;
  k2: number;
  p1: number;
  p2: number;
  k3: number;
};

export type Camera = {
  intrinsics: CameraIntrinsics;
  imageSize: ImageSize;
  distortion: DistortionCoefficients;
};

type CameraJson = {
  intrinsics: CameraIntrinsics;
  image_size: ImageSize;
  distortion: DistortionCoefficients;
};

export function cameraFromJson(data: CameraJson): Camera {
  return {
    intrinsics: {
      fx: data.intrinsics.fx,
      fy: data.intrinsics.fy,
      cx: data.intrinsics.cx,
      cy: data.intrinsics.cy,
    },
    imageSize: {
      width: data.image_size.width,
      height: data.image_size.height,
    },
    distortion: {
      k1: data.distortion.k1,
      k2: data.distortion.k2,
      p1: data.distortion.p1,
      p2: data.distortion.p2,
      k3: data.distortion.k3,
    },
  };
}

export function cameraToJson(camera: Camera): CameraJson {
  return {
    intrinsics: camera.intrinsics,
    image_size: camera.imageSize,
    distortion: camera.distortion,
  };
}

export type Pose = {
  rotationMatrix: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];

  translation: [number, number, number];
};

export type PoseDisplayInstance = {
  id: string;
  pose: Pose;
  cadModelUrl: string;
  isActive: boolean;
};

export type AxisDisplayMode = "mesh" | "lines" | "hidden";

export type ReprojectionError = {
  meanPx: number;
  rmsePx: number;
  perPointPx: number[];
};

export type PoseEstimationResult = {
  pose: Pose;
  reprojectionError: ReprojectionError;
};
