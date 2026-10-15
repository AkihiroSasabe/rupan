import * as THREE from "three";
import { ArcballControls } from "three/examples/jsm/controls/ArcballControls.js";
import type { ViewerCamera } from "./viewerProjection";

const CUBE_SIZE = 104;
const CUBE_MARGIN = 10;
const EDGE_THRESHOLD = 0.58;
const AXIS_ALIGNMENT_EPSILON = 1e-6;

// 現在使用中の Three.js 実装は target を公開しているが、型定義にはまだ載っていない。
export type ArcballControlsWithTarget = ArcballControls & {
  target: THREE.Vector3;
};

/**
 * 同じ WebGL canvas の右上だけを使う、小型の視点選択キューブ。
 * ViewHelper と同じく、メインの renderer に小さな viewport を一時的に設定して描画する。
 */
export class NavigationCube {
  private mainCamera: ViewerCamera;
  private readonly controls: ArcballControlsWithTarget;
  private readonly domElement: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(
    -1.6,
    1.6,
    1.6,
    -1.6,
    0.1,
    10,
  );
  private readonly cube: THREE.Mesh<
    THREE.BoxGeometry,
    THREE.MeshBasicMaterial[]
  >;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly labelTextures: THREE.CanvasTexture[] = [];
  private readonly rotateLeftButton: HTMLButtonElement;
  private readonly rotateRightButton: HTMLButtonElement;
  private readonly onCanvasPointerDown: (event: PointerEvent) => void;
  private readonly onCanvasClick: (event: MouseEvent) => void;
  private readonly onControlsChange: () => void;

  constructor(
    mainCamera: ViewerCamera,
    controls: ArcballControlsWithTarget,
    domElement: HTMLCanvasElement,
    container: HTMLElement,
  ) {
    this.mainCamera = mainCamera;
    this.controls = controls;
    this.domElement = domElement;
    this.camera.position.set(0, 0, 4);

    this.onControlsChange = () => {
      this.restoreCameraUpFromOrientation();
    };
    this.controls.addEventListener("change", this.onControlsChange);

    const geometry = new THREE.BoxGeometry(1.7, 1.7, 1.7);
    const materials = [
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
      new THREE.MeshBasicMaterial({ color: 0x991b1b }),
      new THREE.MeshBasicMaterial({ color: 0x22c55e }),
      new THREE.MeshBasicMaterial({ color: 0x166534 }),
      new THREE.MeshBasicMaterial({ color: 0x3b82f6 }),
      new THREE.MeshBasicMaterial({ color: 0x1d4ed8 }),
    ];
    this.cube = new THREE.Mesh(geometry, materials);
    this.addAxisLabel("+X", new THREE.Vector3(0.88, 0, 0));
    this.addAxisLabel("−X", new THREE.Vector3(-0.88, 0, 0));
    this.addAxisLabel("+Y", new THREE.Vector3(0, 0.88, 0));
    this.addAxisLabel("−Y", new THREE.Vector3(0, -0.88, 0));
    this.addAxisLabel("+Z", new THREE.Vector3(0, 0, 0.88));
    this.addAxisLabel("−Z", new THREE.Vector3(0, 0, -0.88));
    this.scene.add(this.cube);

    const controlsElement = document.createElement("div");
    controlsElement.className = "navigation-cube-controls";
    controlsElement.setAttribute("aria-label", "Navigation cube controls");

    this.rotateLeftButton = this.createViewAxisRotationButton(
      "⟲",
      -Math.PI / 12,
      "視線軸を反時計回りに回転",
    );
    this.rotateRightButton = this.createViewAxisRotationButton(
      "⟳",
      Math.PI / 12,
      "視線軸を時計回りに回転",
    );
    controlsElement.append(this.rotateLeftButton, this.rotateRightButton);
    container.appendChild(controlsElement);

    this.onCanvasPointerDown = (event) => {
      if (this.isInsideCube(event.clientX, event.clientY)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    this.onCanvasClick = (event) => {
      if (!this.isInsideCube(event.clientX, event.clientY)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.selectView(event.clientX, event.clientY);
    };
    // capture phase で処理し、ArcballControls や CAD の点選択へ渡さない。
    domElement.addEventListener("pointerdown", this.onCanvasPointerDown, true);
    domElement.addEventListener("click", this.onCanvasClick, true);
  }

  setMainCamera(camera: ViewerCamera) {
    this.mainCamera = camera;
    this.restoreCameraUpFromOrientation();
  }

  render(renderer: THREE.WebGLRenderer) {
    // メインカメラの逆回転を使うことで、キューブは常に現在の視点と対応して見える。
    this.cube.quaternion.copy(this.mainCamera.quaternion).invert();
    this.cube.updateMatrixWorld();

    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4());
    const scissorTest = renderer.getScissorTest();
    const x = this.domElement.offsetWidth - CUBE_SIZE - CUBE_MARGIN;
    const y = this.domElement.offsetHeight - CUBE_SIZE - CUBE_MARGIN;

    renderer.setScissorTest(true);
    renderer.setViewport(x, y, CUBE_SIZE, CUBE_SIZE);
    renderer.setScissor(x, y, CUBE_SIZE, CUBE_SIZE);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(scissorTest);
  }

  dispose() {
    this.domElement.removeEventListener(
      "pointerdown",
      this.onCanvasPointerDown,
      true,
    );
    this.domElement.removeEventListener("click", this.onCanvasClick, true);
    this.controls.removeEventListener("change", this.onControlsChange);
    this.cube.geometry.dispose();
    this.cube.material.forEach((material) => material.dispose());
    this.cube.children.forEach((child) => {
      if (child instanceof THREE.Sprite) {
        child.material.dispose();
      }
    });
    this.labelTextures.forEach((texture) => texture.dispose());
    this.rotateLeftButton.parentElement?.remove();
  }

  private createViewAxisRotationButton(
    label: string,
    angle: number,
    title: string,
  ) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "navigation-cube-rotation-button";
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.rotateAroundViewAxis(angle);
    });
    return button;
  }

  private addAxisLabel(text: string, position: THREE.Vector3) {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    context.fillStyle = "rgba(15, 23, 42, 0.82)";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#ffffff";
    context.font = "bold 30px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    this.labelTextures.push(texture);
    const label = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
      }),
    );
    label.position.copy(position);
    label.scale.set(0.55, 0.37, 1);
    this.cube.add(label);
  }

  private isInsideCube(clientX: number, clientY: number) {
    const rect = this.domElement.getBoundingClientRect();
    return (
      clientX >= rect.right - CUBE_SIZE - CUBE_MARGIN &&
      clientX <= rect.right - CUBE_MARGIN &&
      clientY >= rect.top + CUBE_MARGIN &&
      clientY <= rect.top + CUBE_SIZE + CUBE_MARGIN
    );
  }

  private selectView(clientX: number, clientY: number) {
    const rect = this.domElement.getBoundingClientRect();
    const left = rect.right - CUBE_SIZE - CUBE_MARGIN;
    const top = rect.top + CUBE_MARGIN;
    this.pointer.set(
      ((clientX - left) / CUBE_SIZE) * 2 - 1,
      -((clientY - top) / CUBE_SIZE) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const intersection = this.raycaster.intersectObject(this.cube)[0];
    if (!intersection) {
      return;
    }

    // 面の中央、辺、角を判別し、それぞれ 1・2・3 軸を組み合わせた視点へ移動する。
    const localPoint = intersection.point.clone();
    this.cube.worldToLocal(localPoint);
    const direction = new THREE.Vector3(
      Math.abs(localPoint.x) >= EDGE_THRESHOLD ? Math.sign(localPoint.x) : 0,
      Math.abs(localPoint.y) >= EDGE_THRESHOLD ? Math.sign(localPoint.y) : 0,
      Math.abs(localPoint.z) >= EDGE_THRESHOLD ? Math.sign(localPoint.z) : 0,
    );
    if (direction.lengthSq() === 0) {
      direction.copy(intersection.face?.normal ?? new THREE.Vector3(0, 0, 1));
    }
    this.moveToDirection(direction.normalize());
  }

  private moveToDirection(direction: THREE.Vector3) {
    // `camera.up` は lookAt() に渡す基準値なので、カメラ回転から実際の画面上方向を取得する。
    const previousScreenUp = this.getScreenUpDirection();
    const nextScreenUp = this.getNextScreenUpDirection(
      direction,
      previousScreenUp,
    );
    const distance = this.mainCamera.position.distanceTo(this.controls.target);
    this.mainCamera.position
      .copy(this.controls.target)
      .addScaledVector(direction, distance);
    this.mainCamera.up.copy(nextScreenUp);
    this.mainCamera.lookAt(this.controls.target);
    this.syncControls();
  }

  private getScreenUpDirection() {
    this.mainCamera.updateMatrixWorld();
    return new THREE.Vector3(0, 1, 0)
      .applyQuaternion(
        this.mainCamera.getWorldQuaternion(new THREE.Quaternion()),
      )
      .normalize();
  }

  private restoreCameraUpFromOrientation() {
    // ArcballControls は独自の計算で camera.up を更新するため、
    // クォータニオンが示す実際の画面上方向へ戻し、視線との平行を防ぐ。
    this.mainCamera.up.copy(this.getScreenUpDirection());
  }

  private getNextScreenUpDirection(
    direction: THREE.Vector3,
    previousScreenUp: THREE.Vector3,
  ) {
    const worldAxisCandidates = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ].filter(
      (candidate) =>
        Math.abs(candidate.dot(direction)) < AXIS_ALIGNMENT_EPSILON,
    );

    // 面を選んだ場合は、視線に直交する世界座標の4軸方向だけから選ぶ。
    if (worldAxisCandidates.length === 4) {
      return worldAxisCandidates.reduce((closestCandidate, candidate) =>
        candidate.dot(previousScreenUp) > closestCandidate.dot(previousScreenUp)
          ? candidate
          : closestCandidate,
      );
    }

    // 辺・角を選んだ場合は、前の画面上方向を新しい視線に直交する平面へ写す。
    const projectedUp = previousScreenUp
      .clone()
      .addScaledVector(direction, -previousScreenUp.dot(direction));
    if (projectedUp.lengthSq() > AXIS_ALIGNMENT_EPSILON) {
      return projectedUp.normalize();
    }

    // 前の画面上方向が新しい視線と平行な場合は、最も平行でない世界軸を使う。
    const fallbackAxis = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ].reduce((leastParallelAxis, candidate) =>
      Math.abs(candidate.dot(direction)) <
      Math.abs(leastParallelAxis.dot(direction))
        ? candidate
        : leastParallelAxis,
    );
    return fallbackAxis
      .addScaledVector(direction, -fallbackAxis.dot(direction))
      .normalize();
  }

  private rotateAroundViewAxis(angle: number) {
    // これは Euler 角の roll ではない。位置と注視点を固定し、現在の視線だけを軸に回す操作。
    const viewAxis = this.controls.target
      .clone()
      .sub(this.mainCamera.position)
      .normalize();
    this.mainCamera.up.applyAxisAngle(viewAxis, angle);
    this.mainCamera.lookAt(this.controls.target);
    this.syncControls();
  }

  private syncControls() {
    // ArcballControls 内部のカメラ状態も同期しないと、次のドラッグ開始時に視点が跳ねる。
    this.mainCamera.updateMatrix();
    this.controls.setCamera(this.mainCamera);
    this.controls.setGizmosVisible(false);
  }
}
