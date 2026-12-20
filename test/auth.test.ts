import { describe, expect, it } from "vitest";
import { bearerToken, findAgentByToken, sha256Hex, timingSafeEqual } from "../src/auth";
import { parseAgents } from "../src/config";
import { agentsConfig, TOKEN_A, TOKEN_B } from "./helpers";

describe("auth", () => {
  it("SHA-256 표준 값과 맞는다", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("timingSafeEqual", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });

  it("토큰으로 에이전트를 찾는다", async () => {
    const agents = parseAgents(await agentsConfig());
    expect((await findAgentByToken(TOKEN_A, agents))?.id).toBe("claude");
    expect((await findAgentByToken(TOKEN_B, agents))?.id).toBe("monitor");
    expect(await findAgentByToken(TOKEN_A + "x", agents)).toBeNull();
    expect(await findAgentByToken("short", agents)).toBeNull();
  });

  it("Bearer 헤더를 읽는다", () => {
    const req = (v?: string) => new Request("https://x", { headers: v ? { authorization: v } : {} });
    expect(bearerToken(req("Bearer abc"))).toBe("abc");
    expect(bearerToken(req("bearer  abc "))).toBe("abc");
    expect(bearerToken(req("Basic abc"))).toBeNull();
    expect(bearerToken(req())).toBeNull();
  });
});
