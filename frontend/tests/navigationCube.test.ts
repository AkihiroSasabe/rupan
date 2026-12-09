import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { NavigationCube } from "../src/features/annotation/NavigationCube.ts";

class ElementStub {
  className = "";
  textContent = "";
  title = "";
  type = "";
  parentElement: ElementStub | null = null;
  children: ElementStub[] = [];
  listeners = new Map<string, (event: any) => void>();
  setAttribute() {}
  append(...children: ElementStub[]) {
    children.forEach((child) => this.appendChild(child));
  }
  appendChild(child: ElementStub) {
    child.parentElement = this;
    this.children.push(child);
  }
  addEventListener(name: string, listener: (event: any) => void) {
    this.listeners.set(name, listener);
  }
  removeEventListener() {}
  remove() {}
  getContext() {
    return { fillRect() {}, strokeRect() {}, fillText() {} };
  }
  click() {
    this.listeners.get("click")?.({
      preventDefault() {},
      stopPropagation() {},
    });
  }
}

test("軸ボタンは選択座標系の方向から現在の注視点を見る", () => {
  const originalDocument = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => new ElementStub() },
  });
  try {
    const container = new ElementStub();
    const canvas = new ElementStub();
    const camera = new THREE.PerspectiveCamera();
    const target = new THREE.Vector3(4, 5, 6);
    camera.position.copy(target).add(new THREE.Vector3(0, 0, 10));
    camera.lookAt(target);
    let syncCount = 0;
    const controls = {
      target,
      addEventListener() {},
      removeEventListener() {},
      setCamera() {
        syncCount++;
      },
      setGizmosVisible() {},
    };
    const cube = new NavigationCube(
      camera,
      controls as never,
      canvas as never,
      container as never,
      undefined,
      true,
    );
    const buttons = container.children[1].children;
    assert.deepEqual(
      buttons.map((button) => button.textContent),
      ["−X", "−Y", "−Z", "+X", "+Y", "+Z"],
    );
    const cameraFrame = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI,
    );
    const objectFrame = cameraFrame
      .clone()
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          Math.PI / 2,
        ),
      );
    for (const frame of [cameraFrame, objectFrame]) {
      cube.setFrameRotation(frame);
      const directions = [
        [-1, 0, 0],
        [0, -1, 0],
        [0, 0, -1],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
      buttons.forEach((button, index) => {
        button.click();
        const expected = new THREE.Vector3(
          ...(directions[index] as [number, number, number]),
        ).applyQuaternion(frame);
        const actual = camera.position.clone().sub(target);
        assert.ok(Math.abs(actual.length() - 10) < 1e-8);
        assert.ok(actual.normalize().distanceTo(expected) < 1e-8);
        assert.ok(Math.abs(camera.up.dot(expected)) < 1e-8);
      });
    }
    assert.equal(syncCount, 12);
    assert.deepEqual(target.toArray(), [4, 5, 6]);
    cube.dispose();
  } finally {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: originalDocument,
    });
  }
});
