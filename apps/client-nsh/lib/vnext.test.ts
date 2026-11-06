import { expect, test } from "nsh/test";
import {
  clientHello,
  formatSessionFrame,
  mediaRequest,
  parseVnextFrame,
  sessionDecide,
  sessionEnqueue,
  sessionStop,
} from "./vnext";

test("parseVnextFrame accepts session envelopes", () => {
  const raw = JSON.stringify({
    v: 1,
    type: "session.event",
    payload: { sessionId: "live", event: { kind: "text", text: "hi", ts: 1 } },
  });
  const frame = parseVnextFrame(raw);
  expect(frame?.type).toBe("session.event");
  expect(parseVnextFrame("not-json")).toBe(null);
});

test("enqueue and decide helpers", () => {
  expect(sessionEnqueue("live", "hello")).toEqual({
    v: 1,
    type: "session.enqueue",
    payload: { sessionId: "live", prompt: "hello" },
  });
  expect(sessionDecide("live", "req-1", true).payload.allow).toBe(true);
  expect(sessionStop("live")).toEqual({
    v: 1,
    type: "session.stop",
    payload: { sessionId: "live" },
  });
  expect(clientHello().payload.e2e).toBe(false);
  expect(mediaRequest("live").type).toBe("media.request");
});

test("formatSessionFrame summarizes kinds", () => {
  expect(formatSessionFrame({ kind: "text", text: "hi" })).toBe("agent · hi");
  expect(formatSessionFrame({ kind: "permission", req: { tool: "Bash", summary: "rm" } })).toBe(
    "ask · Bash rm",
  );
});
