import { expect, test } from "nsh/test";
import { openSealed, roomIdFromToken, sealJson } from "./e2e";

test("roomIdFromToken matches Node sha256 prefix", () => {
  expect(roomIdFromToken("pair-test-token")).toBe("1a24c9af60bae9d62f06f9d42bfedcee");
});

test("seal/open roundtrip", async () => {
  const secret = "pair-test-token";
  const inner = { v: 1, type: "session.enqueue", payload: { sessionId: "live", prompt: "hi" } };
  const sealed = await sealJson(secret, inner);
  expect(sealed.type).toBe("vnext.sealed");
  const opened = await openSealed(secret, sealed);
  expect(opened).toEqual(inner);
});

test("wrong secret fails to open", async () => {
  const sealed = await sealJson("alpha", { v: 1, type: "x", payload: {} });
  let failed = false;
  try {
    await openSealed("beta", sealed);
  } catch {
    failed = true;
  }
  expect(failed).toBe(true);
});
