import * as THREE from "three";

import type { ArcballControlsWithTarget } from "./NavigationCube";
import type { Pose } from "./types";
import type { ViewerCamera } from "./viewerProjection";

type DragMode = "translate" | "rotate";

type DragState = {
  mode: DragMode;
  pointerId: number;
  startMatrix: THREE.Matrix4;
  pivot: THREE.Vector3;
  viewAxis: THREE.Vector3;
  plane: THREE.Plane;
  startPlanePoint: THREE.Vector3 | null;
  previousPointerAngle: number;
  rotationAngle: number;
  changed: boolean;
};

const RING_RADIUS_PX = 64;
const RING_HIT_HALF_WIDTH_PX = 12;
const CENTER_HIT_RADIUS_PX = 18;
const DEFAULT_CURSOR = "";

// OpenCVのカメラ座標（Y下・Z前）とThree.js座標（Y上・Z後）を変換する。
const OPENCV_TO_THREE = new THREE.Matrix4().set(
  1,
  0,
  0,
  0,
  0,
  -1,
  0,
  0,
  0,
  0,
  -1,
  0,
  0,
  0,
  0,
  1,
);

export function poseToThreeMatrix(pose: Pose) {
  const rotation = pose.rotationMatrix;
  const translation = pose.translation;

  return new THREE.Matrix4().set(
    rotation[0][0],
    rotation[0][1],
    rotation[0][2],
    translation[0],
    -rotation[1][0],
    -rotation[1][1],
    -rotation[1][2],
    -translation[1],
    -rotation[2][0],
    -rotation[2][1],
    -rotation[2][2],
    -translation[2],
    0,
    0,
    0,
    1,
  );
}

export function threeMatrixToPose(matrix: THREE.Matrix4): Pose {
  // 同じ変換行列をもう一度左から掛けると、Three.js座標からOpenCV座標へ戻る。
  const cvMatrix = OPENCV_TO_THREE.clone().multiply(matrix);
  const elements = cvMatrix.elements;

  return {
    rotationMatrix: [
      [elements[0], elements[4], elements[8]],
      [elements[1], elements[5], elements[9]],
      [elements[2], elements[6], elements[10]],
    ],
    translation: [elements[12], elements[13], elements[14]],
  };
}

/**
 * CAD中心に表示する、画面基準の簡易姿勢調整ギズモ。
 * 中央の点は画面に平行な移動、外側の円は視線軸まわりの回転を担当する。
 */
export class ScreenSpacePoseGizmo {
  private readonly scene: THREE.Scene;
  private readonly domElement: HTMLCanvasElement;
  private readonly controls: ArcballControlsWithTarget;
  private readonly getCamera: () => ViewerCamera | null;
  private readonly poseRoot: THREE.Group;
  private readonly localCenter: THREE.Vector3;
  private readonly onPoseChange: (pose: Pose) => void;
  private readonly root = new THREE.Group();
  private readonly ringMaterial = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly centerMaterial = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly ring: THREE.Mesh;
  private readonly centerHandle: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private enabled = false;
  private dragState: DragState | null = null;

  constructor(options: {
    scene: THREE.Scene;
    domElement: HTMLCanvasElement;
    controls: ArcballControlsWithTarget;
    getCamera: () => ViewerCamera | null;
    poseRoot: THREE.Group;
    localCenter: THREE.Vector3;
    onPoseChange: (pose: Pose) => void;
  }) {
    this.scene = options.scene;
    this.domElement = options.domElement;
    this.controls = options.controls;
    this.getCamera = options.getCamera;
    this.poseRoot = options.poseRoot;
    this.localCenter = options.localCenter.clone();
    this.onPoseChange = options.onPoseChange;

    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.87, 1, 96),
      this.ringMaterial,
    );
    this.centerHandle = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 32),
      this.centerMaterial,
    );
    this.ring.renderOrder = 1000;
    this.centerHandle.renderOrder = 1001;
    this.root.add(this.ring, this.centerHandle);
    this.root.visible = false;
    this.scene.add(this.root);

    // capture phaseで先に処理し、ギズモ上のドラッグをArcballControlsへ渡さない。
    this.domElement.addEventListener(
      "pointerdown",
      this.handlePointerDown,
      true,
    );
    this.domElement.addEventListener(
      "pointermove",
      this.handlePointerMove,
      true,
    );
    this.domElement.addEventListener("pointerup", this.handlePointerUp, true);
    this.domElement.addEventListener(
      "pointercancel",
      this.handlePointerUp,
      true,
    );
    this.domElement.addEventListener("pointerleave", this.handlePointerLeave);
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      this.cancelDrag();
      this.setHoveredMode(null);
      this.root.visible = false;
    }
  }

  update(camera: ViewerCamera) {
    if (!this.enabled) {
      this.root.visible = false;
      return;
    }

    this.poseRoot.updateMatrixWorld(true);
    camera.updateMatrixWorld();

    const pivot = this.localCenter
      .clone()
      .applyMatrix4(this.poseRoot.matrixWorld);
    const projectedPivot = pivot.clone().project(camera);
    const height = Math.max(this.domElement.clientHeight, 1);
    let visibleWorldHeight: number;

    if (camera instanceof THREE.OrthographicCamera) {
      visibleWorldHeight = (camera.top - camera.bottom) / camera.zoom;
    } else {
      const cameraSpacePivot = pivot
        .clone()
        .applyMatrix4(camera.matrixWorldInverse);
      const distance = Math.max(-cameraSpacePivot.z, Number.EPSILON);
      visibleWorldHeight =
        2 *
        distance *
        Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2));
    }

    const worldRadius = (visibleWorldHeight * RING_RADIUS_PX) / height;
    this.root.position.copy(pivot);
    this.root.quaternion.copy(
      camera.getWorldQuaternion(new THREE.Quaternion()),
    );
    this.root.scale.setScalar(worldRadius);
    this.root.visible = projectedPivot.z >= -1 && projectedPivot.z <= 1;
  }

  dispose() {
    this.cancelDrag();
    this.domElement.removeEventListener(
      "pointerdown",
      this.handlePointerDown,
      true,
    );
    this.domElement.removeEventListener(
      "pointermove",
      this.handlePointerMove,
      true,
    );
    this.domElement.removeEventListener(
      "pointerup",
      this.handlePointerUp,
      true,
    );
    this.domElement.removeEventListener(
      "pointercancel",
      this.handlePointerUp,
      true,
    );
    this.domElement.removeEventListener(
      "pointerleave",
      this.handlePointerLeave,
    );
    this.scene.remove(this.root);
    this.ring.geometry.dispose();
    this.centerHandle.geometry.dispose();
    this.ringMaterial.dispose();
    this.centerMaterial.dispose();
  }

  private readonly handlePointerDown = (event: PointerEvent) => {
    if (!this.enabled || event.button !== 0) {
      return;
    }

    const camera = this.getCamera();
    const mode = camera
      ? this.pickMode(event.clientX, event.clientY, camera)
      : null;
    if (!camera || !mode) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    this.domElement.setPointerCapture(event.pointerId);
    this.controls.enabled = false;

    this.poseRoot.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const pivot = this.localCenter
      .clone()
      .applyMatrix4(this.poseRoot.matrixWorld);
    const viewAxis = this.getViewAxis(camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      viewAxis,
      pivot,
    );
    const startPlanePoint =
      mode === "translate"
        ? this.intersectPointerPlane(
            event.clientX,
            event.clientY,
            camera,
            plane,
          )
        : null;
    const center = this.getScreenCenter(camera);

    this.dragState = {
      mode,
      pointerId: event.pointerId,
      startMatrix: this.poseRoot.matrix.clone(),
      pivot,
      viewAxis,
      plane,
      startPlanePoint,
      previousPointerAngle: Math.atan2(
        -(event.clientY - center.y),
        event.clientX - center.x,
      ),
      rotationAngle: 0,
      changed: false,
    };
    this.setHoveredMode(mode);
    this.domElement.style.cursor = mode === "translate" ? "move" : "grabbing";
  };

  private readonly handlePointerMove = (event: PointerEvent) => {
    const camera = this.getCamera();
    if (!camera) {
      return;
    }

    const drag = this.dragState;
    if (!drag) {
      this.setHoveredMode(this.pickMode(event.clientX, event.clientY, camera));
      return;
    }
    if (event.pointerId !== drag.pointerId) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (drag.mode === "translate") {
      this.updateTranslation(event.clientX, event.clientY, camera, drag);
    } else {
      this.updateRotation(event.clientX, event.clientY, camera, drag);
    }
  };

  private readonly handlePointerUp = (event: PointerEvent) => {
    if (!this.dragState || event.pointerId !== this.dragState.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.finishDrag(event.pointerId);

    const camera = this.getCamera();
    this.setHoveredMode(
      camera ? this.pickMode(event.clientX, event.clientY, camera) : null,
    );
  };

  private readonly handlePointerLeave = () => {
    if (!this.dragState) {
      this.setHoveredMode(null);
    }
  };

  private updateTranslation(
    clientX: number,
    clientY: number,
    camera: ViewerCamera,
    drag: DragState,
  ) {
    if (!drag.startPlanePoint) {
      return;
    }
    const currentPoint = this.intersectPointerPlane(
      clientX,
      clientY,
      camera,
      drag.plane,
    );
    if (!currentPoint) {
      return;
    }

    const offset = currentPoint.sub(drag.startPlanePoint);
    const correction = new THREE.Matrix4().makeTranslation(
      offset.x,
      offset.y,
      offset.z,
    );
    this.poseRoot.matrix.copy(correction.multiply(drag.startMatrix));
    this.poseRoot.matrixWorldNeedsUpdate = true;
    drag.changed = offset.lengthSq() > Number.EPSILON;
  }

  private updateRotation(
    clientX: number,
    clientY: number,
    camera: ViewerCamera,
    drag: DragState,
  ) {
    const center = this.getScreenCenter(camera);
    const pointerAngle = Math.atan2(-(clientY - center.y), clientX - center.x);
    let angleStep = pointerAngle - drag.previousPointerAngle;

    // atan2の境界をまたいでも、回転方向が反転しないように差分を丸める。
    if (angleStep > Math.PI) {
      angleStep -= Math.PI * 2;
    } else if (angleStep < -Math.PI) {
      angleStep += Math.PI * 2;
    }
    drag.previousPointerAngle = pointerAngle;
    drag.rotationAngle += angleStep;

    const rotation = new THREE.Matrix4().makeRotationAxis(
      drag.viewAxis,
      drag.rotationAngle,
    );
    const correction = new THREE.Matrix4()
      .makeTranslation(drag.pivot.x, drag.pivot.y, drag.pivot.z)
      .multiply(rotation)
      .multiply(
        new THREE.Matrix4().makeTranslation(
          -drag.pivot.x,
          -drag.pivot.y,
          -drag.pivot.z,
        ),
      );
    this.poseRoot.matrix.copy(correction.multiply(drag.startMatrix));
    this.poseRoot.matrixWorldNeedsUpdate = true;
    drag.changed = Math.abs(drag.rotationAngle) > Number.EPSILON;
  }

  private finishDrag(pointerId: number | null) {
    const drag = this.dragState;
    if (!drag) {
      return;
    }

    this.dragState = null;
    this.controls.enabled = true;
    this.domElement.style.cursor = DEFAULT_CURSOR;
    if (pointerId !== null && this.domElement.hasPointerCapture(pointerId)) {
      this.domElement.releasePointerCapture(pointerId);
    }
    if (drag.changed) {
      this.onPoseChange(threeMatrixToPose(this.poseRoot.matrix));
    }
  }

  private cancelDrag() {
    const drag = this.dragState;
    if (!drag) {
      return;
    }
    this.dragState = null;
    this.controls.enabled = true;
    this.domElement.style.cursor = DEFAULT_CURSOR;
    if (this.domElement.hasPointerCapture(drag.pointerId)) {
      this.domElement.releasePointerCapture(drag.pointerId);
    }
  }

  private pickMode(
    clientX: number,
    clientY: number,
    camera: ViewerCamera,
  ): DragMode | null {
    if (!this.root.visible) {
      return null;
    }
    const center = this.getScreenCenter(camera);
    const distance = Math.hypot(clientX - center.x, clientY - center.y);

    if (distance <= CENTER_HIT_RADIUS_PX) {
      return "translate";
    }
    if (Math.abs(distance - RING_RADIUS_PX) <= RING_HIT_HALF_WIDTH_PX) {
      return "rotate";
    }
    return null;
  }

  private getScreenCenter(camera: ViewerCamera) {
    this.poseRoot.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const rect = this.domElement.getBoundingClientRect();
    const projected = this.localCenter
      .clone()
      .applyMatrix4(this.poseRoot.matrixWorld)
      .project(camera);

    return {
      x: rect.left + ((projected.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - projected.y) / 2) * rect.height,
    };
  }

  private getViewAxis(camera: ViewerCamera) {
    // 投影方式にかかわらず、画面の手前方向を固定した回転軸・平面法線にする。
    return camera.getWorldDirection(new THREE.Vector3()).negate().normalize();
  }

  private intersectPointerPlane(
    clientX: number,
    clientY: number,
    camera: ViewerCamera,
    plane: THREE.Plane,
  ) {
    const rect = this.domElement.getBoundingClientRect();
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, camera);
    return this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  private setHoveredMode(mode: DragMode | null) {
    this.ringMaterial.color.set(mode === "rotate" ? 0xfef08a : 0xfacc15);
    this.centerMaterial.color.set(mode === "translate" ? 0x67e8f9 : 0xf8fafc);

    if (!this.dragState) {
      this.domElement.style.cursor =
        mode === "translate"
          ? "move"
          : mode === "rotate"
            ? "grab"
            : DEFAULT_CURSOR;
    }
  }
}
