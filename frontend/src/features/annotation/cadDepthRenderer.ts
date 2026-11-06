import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import type { CadDepthMap } from "./depthTranslationRefinement";
import type { Camera, Pose } from "./types";

export type CadDepthRenderSession = {
  render: (pose: Pose) => CadDepthMap;
  dispose: () => void;
};

function setPoseMatrix(poseRoot: THREE.Group, pose: Pose) {
  const rotation = pose.rotationMatrix;
  const translation = pose.translation;

  // OpenCV座標（Y下・Z前）からThree.js座標（Y上・-Z前）へ変換する。
  poseRoot.matrix.set(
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
  poseRoot.matrixWorldNeedsUpdate = true;
  poseRoot.updateMatrixWorld(true);
}

function setProjectionMatrix(
  renderCamera: THREE.PerspectiveCamera,
  camera: Camera,
  width: number,
  height: number,
  near: number,
  far: number,
) {
  const { fx, fy, cx, cy } = camera.intrinsics;

  renderCamera.projectionMatrix.set(
    (2 * fx) / width,
    0,
    1 - (2 * cx) / width,
    0,
    0,
    (2 * fy) / height,
    (2 * cy) / height - 1,
    0,
    0,
    0,
    -(far + near) / (far - near),
    -(2 * far * near) / (far - near),
    0,
    0,
    -1,
    0,
  );
  renderCamera.projectionMatrixInverse
    .copy(renderCamera.projectionMatrix)
    .invert();
}

function disposeModel(model: THREE.Object3D) {
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) {
      return;
    }
    object.geometry.dispose();
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => material.dispose());
  });
}

export async function createCadDepthRenderSession(
  cadModelUrl: string,
  camera: Camera,
  width: number,
  height: number,
): Promise<CadDepthRenderSession> {
  if (width <= 0 || height <= 0) {
    throw new Error("The depth image size is invalid.");
  }
  if (camera.imageSize.width !== width || camera.imageSize.height !== height) {
    throw new Error(
      `The camera image size (${camera.imageSize.width}×${camera.imageSize.height}) does not match the depth image size (${width}×${height}).`,
    );
  }

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: true,
  });
  renderer.setClearColor(0x000000, 0);

  const gl = renderer.getContext();
  if (!gl.getExtension("EXT_color_buffer_float")) {
    renderer.dispose();
    renderer.forceContextLoss();
    throw new Error(
      "This browser does not support floating-point CAD depth rendering.",
    );
  }

  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  renderTarget.texture.colorSpace = THREE.NoColorSpace;

  const depthMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
    vertexShader: `
      varying float cameraDepth;

      void main() {
        vec4 cameraPosition = modelViewMatrix * vec4(position, 1.0);
        cameraDepth = -cameraPosition.z;
        gl_Position = projectionMatrix * cameraPosition;
      }
    `,
    fragmentShader: `
      precision highp float;
      varying float cameraDepth;

      void main() {
        gl_FragColor = vec4(cameraDepth, 0.0, 0.0, 1.0);
      }
    `,
  });

  const scene = new THREE.Scene();
  scene.overrideMaterial = depthMaterial;
  const poseRoot = new THREE.Group();
  poseRoot.matrixAutoUpdate = false;
  scene.add(poseRoot);

  const renderCamera = new THREE.PerspectiveCamera();
  renderCamera.matrixAutoUpdate = false;
  renderCamera.matrix.identity();
  renderCamera.matrixWorld.identity();
  renderCamera.matrixWorldInverse.identity();

  let model: THREE.Object3D;
  try {
    const gltf = await new GLTFLoader().loadAsync(cadModelUrl);
    model = gltf.scene;
    poseRoot.add(model);
  } catch (error) {
    depthMaterial.dispose();
    renderTarget.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    throw error;
  }

  let isDisposed = false;

  function render(pose: Pose): CadDepthMap {
    if (isDisposed) {
      throw new Error("A disposed CAD depth renderer cannot be used.");
    }

    setPoseMatrix(poseRoot, pose);
    const worldBox = new THREE.Box3().setFromObject(poseRoot, true);
    const nearestDepth = -worldBox.max.z;
    const farthestDepth = -worldBox.min.z;
    if (
      worldBox.isEmpty() ||
      !Number.isFinite(nearestDepth) ||
      !Number.isFinite(farthestDepth) ||
      nearestDepth <= 0
    ) {
      throw new Error("Part or all of the CAD model is behind the camera.");
    }

    const near = Math.max(nearestDepth * 0.5, 0.001);
    const far = Math.max(farthestDepth * 1.5, near + 1);
    setProjectionMatrix(renderCamera, camera, width, height, near, far);

    renderer.setRenderTarget(renderTarget);
    renderer.clear(true, true, true);
    renderer.render(scene, renderCamera);

    const rgbaPixels = new Float32Array(width * height * 4);
    renderer.readRenderTargetPixels(
      renderTarget,
      0,
      0,
      width,
      height,
      rgbaPixels,
    );
    renderer.setRenderTarget(null);

    const values = new Float32Array(width * height);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const webGlY = height - 1 - y;
      for (let x = 0; x < width; x += 1) {
        const sourceIndex = (webGlY * width + x) * 4;
        const targetIndex = y * width + x;
        const renderedDepth = rgbaPixels[sourceIndex];
        const renderedAlpha = rgbaPixels[sourceIndex + 3];
        if (
          renderedAlpha > 0.5 &&
          Number.isFinite(renderedDepth) &&
          renderedDepth > 0
        ) {
          values[targetIndex] = renderedDepth;
          mask[targetIndex] = 1;
        }
      }
    }

    return { width, height, values, mask };
  }

  function dispose() {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    disposeModel(model);
    depthMaterial.dispose();
    renderTarget.dispose();
    renderer.dispose();
    // 深度評価の対象画像が変わったら、GPUの描画コンテキストも解放する。
    renderer.forceContextLoss();
  }

  return { render, dispose };
}
