import { normalColors } from "./pointCloudColors";

self.onmessage = (event: MessageEvent<Float32Array>) => {
  const colors = normalColors(event.data);
  self.postMessage(colors, { transfer: [colors.buffer] });
};
