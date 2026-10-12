import * as THREE from "three";

export type ProjectionType = "orthographic" | "perspective";

export type ViewerCamera = THREE.OrthographicCamera | THREE.PerspectiveCamera;

export function createViewerCamera(
  projectionType: ProjectionType,
  width: number,
  height: number,
  near: number,
  far: number,
): ViewerCamera {
  const aspect = width / height;

  if (projectionType === "perspective") {
    return new THREE.PerspectiveCamera(45, aspect, near, far);
  }

  return new THREE.OrthographicCamera(-aspect, aspect, 1, -1, near, far);
}

export function resizeViewerCamera(
  camera: ViewerCamera,
  width: number,
  height: number,
) {
  const aspect = width / height;

  if (camera instanceof THREE.PerspectiveCamera) {
    camera.aspect = aspect;
  } else {
    const frustumHeight = camera.top - camera.bottom;
    camera.left = (-frustumHeight * aspect) / 2;
    camera.right = (frustumHeight * aspect) / 2;
  }

  camera.updateProjectionMatrix();
}

// 平行投影で、対象を少し余白を持たせて画面内へ収める。
export function fitOrthographicCamera(
  camera: THREE.OrthographicCamera,
  size: THREE.Vector3,
  width: number,
  height: number,
) {
  const aspect = width / height;
  const diameter = size.length() || 1;
  const frustumHeight = (diameter * 1.2) / Math.min(aspect, 1);

  camera.zoom = 1;
  camera.top = frustumHeight / 2;
  camera.bottom = -frustumHeight / 2;
  camera.left = (-frustumHeight * aspect) / 2;
  camera.right = (frustumHeight * aspect) / 2;
  camera.updateProjectionMatrix();
}

// 投影方式を替えても、注視点における見かけの大きさが変わらないようにする。
export function copyViewerCameraView(
  source: ViewerCamera,
  destination: ViewerCamera,
  target: THREE.Vector3,
  width: number,
  height: number,
) {
  const direction = source.position.clone().sub(target);
  const sourceDistance = Math.max(direction.length(), Number.EPSILON);
  direction.normalize();

  destination.near = source.near;
  destination.far = source.far;
  destination.up.copy(source.up);

  if (
    source instanceof THREE.PerspectiveCamera &&
    destination instanceof THREE.OrthographicCamera
  ) {
    const frustumHeight =
      2 * sourceDistance * Math.tan(THREE.MathUtils.degToRad(source.fov / 2));
    destination.zoom = 1;
    destination.top = frustumHeight / 2;
    destination.bottom = -frustumHeight / 2;
    destination.position.copy(source.position);
  } else if (
    source instanceof THREE.OrthographicCamera &&
    destination instanceof THREE.PerspectiveCamera
  ) {
    const visibleHeight = (source.top - source.bottom) / source.zoom;
    const distance =
      visibleHeight /
      (2 * Math.tan(THREE.MathUtils.degToRad(destination.fov / 2)));
    destination.position.copy(target).addScaledVector(direction, distance);
  } else {
    destination.position.copy(source.position);
  }

  resizeViewerCamera(destination, width, height);
  destination.lookAt(target);
  destination.updateMatrix();
}
