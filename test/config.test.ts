import { describe, expect, it } from "vitest";
import { ConfigError, parseAgents, webhookSecretName } from "../src/config";

const hash = (c: string) => c.repeat(64);

describe("parseAgents", () => {
  it("객체와 JSON 문자열을 모두 받는다", () => {
    const cfg = { a: { name: "A", tokenSha256: hash("a"), channels: ["general"] } };
    for (const input of [cfg, JSON.stringify(cfg)]) {
      const [agent] = parseAgents(input);
      expect(agent).toMatchObject({ id: "a", name: "A", defaultChannel: "general", allowMentions: false });
    }
  });

  it("해시는 소문자로 맞춘다", () => {
    const [agent] = parseAgents({ a: { name: "A", tokenSha256: "A".repeat(64), channels: ["x"] } });
    expect(agent.tokenSha256).toBe(hash("a"));
  });

  it.each([
    ["비어 있음", undefined],
    ["JSON 아님", "{nope"],
    ["배열", "[]"],
    ["에이전트 없음", {}],
    ["이름 없음", { a: { tokenSha256: hash("a"), channels: ["g"] } }],
    ["discord 들어간 이름", { a: { name: "My Discord Bot", tokenSha256: hash("a"), channels: ["g"] } }],
    ["해시 형식", { a: { name: "A", tokenSha256: "abc", channels: ["g"] } }],
    ["채널 없음", { a: { name: "A", tokenSha256: hash("a"), channels: [] } }],
    ["채널 이름", { a: { name: "A", tokenSha256: hash("a"), channels: ["General Chat"] } }],
    ["기본 채널", { a: { name: "A", tokenSha256: hash("a"), channels: ["g"], defaultChannel: "h" } }],
    ["http 아바타", { a: { name: "A", tokenSha256: hash("a"), channels: ["g"], avatarUrl: "http://x" } }],
    [
      "같은 토큰",
      {
        a: { name: "A", tokenSha256: hash("a"), channels: ["g"] },
        b: { name: "B", tokenSha256: hash("a"), channels: ["g"] },
      },
    ],
  ])("잘못된 설정을 거부한다: %s", (_label, input) => {
    expect(() => parseAgents(input as never)).toThrow(ConfigError);
  });
});

describe("webhookSecretName", () => {
  it("채널 이름을 시크릿 이름으로 바꾼다", () => {
    expect(webhookSecretName("general")).toBe("WEBHOOK_GENERAL");
    expect(webhookSecretName("dev-log")).toBe("WEBHOOK_DEV_LOG");
  });
});
