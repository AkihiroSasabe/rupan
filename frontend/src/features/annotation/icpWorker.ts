import wasmUrl from "./icp.wasm?url";

type IcpExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  icp_alloc: (length: number) => number;
  icp_alloc64: (length: number) => number;
  icp_step: (
    cad: number,
    depth: number,
    config: number,
    output: number,
  ) => void;
  icp_full_step: (
    cad: number,
    cadLength: number,
    cloud: number,
    cloudLength: number,
    config: number,
    output: number,
  ) => void;
};
type Init = { type: "init"; depth: Float32Array; config: number[] };
type FullInit = {
  type: "init-full";
  cad: Float32Array;
  cloud: Float32Array;
  scale: number;
  maxDistance: number;
  plane: boolean;
};
type Run =
  { type: "step"; cad: Float32Array } | { type: "step-full"; pose: number[] };

export type IcpEvaluation = {
  result: number[];
  updateError: string | null;
};

export type IcpResponse =
  | { type: "ready" }
  | ({ type: "result" } & IcpEvaluation)
  | { type: "error"; message: string };

let wasm: IcpExports;
let depthPointer = 0,
  cadPointer = 0,
  configPointer = 0,
  outputPointer = 0;
let length = 0,
  cadLength = 0,
  fullConfig: number[] = [];

self.onmessage = async (event: MessageEvent<Init | FullInit | Run>) => {
  try {
    if (event.data.type === "init" || event.data.type === "init-full") {
      const response = await fetch(wasmUrl);
      if (!response.ok)
        throw new Error("Failed to load the ICP calculation module.");
      const module = await WebAssembly.instantiate(
        await response.arrayBuffer(),
        {},
      );
      wasm = module.instance.exports as IcpExports;
      const full = event.data.type === "init-full";
      const depth = full ? event.data.cloud : event.data.depth;
      length = depth.length;
      cadLength = full ? event.data.cad.length : length;
      depthPointer = wasm.icp_alloc(length);
      cadPointer = wasm.icp_alloc(cadLength);
      configPointer = wasm.icp_alloc64(15);
      outputPointer = wasm.icp_alloc64(17);
      // メモリ確保後にビューを作り、Wasm側のメモリ拡張で無効にならないようにする。
      new Float32Array(wasm.memory.buffer, depthPointer, length).set(depth);
      if (full) {
        new Float32Array(wasm.memory.buffer, cadPointer, cadLength).set(
          event.data.cad,
        );
        fullConfig = [
          event.data.scale,
          event.data.maxDistance,
          event.data.plane ? 1 : 0,
        ];
      } else
        new Float64Array(wasm.memory.buffer, configPointer, 11).set(
          event.data.config,
        );
      self.postMessage({ type: "ready" });
    } else {
      if (!wasm) throw new Error("ICP module is not initialized.");
      if (event.data.type === "step") {
        if (event.data.cad.length !== length)
          throw new Error("ICP image size does not match.");
        new Float32Array(wasm.memory.buffer, cadPointer, length).set(
          event.data.cad,
        );
        wasm.icp_step(cadPointer, depthPointer, configPointer, outputPointer);
      } else {
        new Float64Array(wasm.memory.buffer, configPointer, 15).set([
          ...event.data.pose,
          ...fullConfig,
        ]);
        wasm.icp_full_step(
          cadPointer,
          cadLength,
          depthPointer,
          length,
          configPointer,
          outputPointer,
        );
      }
      const result = Array.from(
        new Float64Array(wasm.memory.buffer, outputPointer, 17),
      );
      const messages: Record<number, string> = {
        [-2]: "Too few valid correspondences. Check depth, distance, and overlap. Projective point-to-plane requires neighboring depth pixels for normals.",
        [-3]: "The update was too large or unstable. Adjust the initial pose or distance limit.",
        [-4]: "The available geometry is insufficient to calculate an update.",
      };
      if (result[0] === -1) throw new Error("Invalid ICP input.");
      const updateError =
        result[0] === 0
          ? null
          : (messages[result[0]] ?? "ICP calculation failed.");
      self.postMessage({ type: "result", result, updateError });
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      message:
        error instanceof Error ? error.message : "ICP calculation failed.",
    });
  }
};
