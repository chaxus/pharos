import { expect, test } from "nsh/test";
import { mediaSignal, webrtcAvailable } from "./webrtc";

test("mediaSignal envelope", () => {
  const env = mediaSignal("live", { kind: "answer", sdp: "v=0" });
  expect(env.type).toBe("media.signal");
  expect(env.payload.sessionId).toBe("live");
  expect((env.payload.signal as { kind: string }).kind).toBe("answer");
});

test("webrtcAvailable is a boolean", () => {
  expect(typeof webrtcAvailable()).toBe("boolean");
});
