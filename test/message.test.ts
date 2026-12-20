import { describe, expect, it } from "vitest";
import {
  buildFromDiscordPayload,
  buildFromRelayMessage,
  LEVEL_COLORS,
  LIMITS,
  RequestError,
  splitContent,
} from "../src/message";
import { agent } from "./helpers";

function expectError(fn: () => unknown, status: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(RequestError);
    expect((err as RequestError).status).toBe(status);
    if (code) expect((err as RequestError).code).toBe(code);
    return;
  }
  throw new Error("에러가 나야 해요");
}

describe("splitContent", () => {
  it("짧은 글은 그대로", () => {
    expect(splitContent("안녕")).toEqual(["안녕"]);
  });

  it("줄바꿈에서 자르고 각 조각은 제한 이하", () => {
    const line = "가".repeat(900);
    const parts = splitContent([line, line, line].join("\n"));
    expect(parts).toEqual([`${line}\n${line}`, line]);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(LIMITS.content);
  });

  it("줄바꿈이 없으면 공백, 그것도 없으면 강제로 자른다", () => {
    const words = Array.from({ length: 500 }, () => "word").join(" ");
    for (const p of splitContent(words)) expect(p.length).toBeLessThanOrEqual(2000);
    const solid = "x".repeat(4500);
    expect(splitContent(solid).map((p) => p.length)).toEqual([2000, 2000, 500]);
  });

  it("이모지를 반으로 자르지 않는다", () => {
    const text = "x".repeat(1999) + "😀" + "y";
    const parts = splitContent(text);
    expect(parts[0]).toBe("x".repeat(1999));
    expect(parts[1].startsWith("😀")).toBe(true);
  });
});

describe("buildFromRelayMessage", () => {
  it("기본 메시지: 등록된 이름·아바타, 멘션 차단, 기본 채널", () => {
    const d = buildFromRelayMessage(agent(), { content: "빌드 끝났어요 @everyone" });
    expect(d.channel).toBe("general");
    expect(d.payloads).toEqual([
      {
        content: "빌드 끝났어요 @everyone",
        username: "Claude",
        avatar_url: "https://example.com/claude.png",
        allowed_mentions: { parse: [] },
      },
    ]);
  });

  it("username/avatar_url을 요청에서 바꿀 수 없다", () => {
    const d = buildFromRelayMessage(agent(), { content: "hi", username: "사칭", avatar_url: "https://evil" });
    expect(d.payloads[0].username).toBe("Claude");
    expect(d.payloads[0].avatar_url).toBe("https://example.com/claude.png");
  });

  it("allowMentions면 사용자·역할 멘션만 허용", () => {
    const d = buildFromRelayMessage(agent({ allowMentions: true }), { content: "<@123>" });
    expect(d.payloads[0].allowed_mentions).toEqual({ parse: ["users", "roles"] });
  });

  it("level/title이면 색이 있는 카드로 보낸다", () => {
    const d = buildFromRelayMessage(agent(), {
      title: "디스크 부족",
      level: "warning",
      content: "/ 92% 사용",
      fields: [{ name: "호스트", value: "mini-pc", inline: true }],
      url: "https://example.com/grafana",
    });
    const [p] = d.payloads;
    expect(p.content).toBeUndefined();
    expect(p.embeds?.[0]).toMatchObject({
      title: "디스크 부족",
      description: "/ 92% 사용",
      color: LEVEL_COLORS.warning,
      url: "https://example.com/grafana",
      fields: [{ name: "호스트", value: "mini-pc", inline: true }],
    });
    expect(typeof p.embeds?.[0].timestamp).toBe("string");
  });

  it("허용되지 않은 채널은 403", () => {
    expectError(() => buildFromRelayMessage(agent({ channels: ["general"] }), { content: "x", channel: "alerts" }), 403, "channel_not_allowed");
  });

  it("긴 글은 여러 메시지로 나누고 embed는 마지막에 붙인다", () => {
    const d = buildFromRelayMessage(agent(), {
      content: "x".repeat(4500),
      embeds: [{ title: "요약", unknownKey: "버려짐" }],
      threadName: "새 글",
    });
    expect(d.payloads).toHaveLength(3);
    expect(d.payloads[0].thread_name).toBe("새 글");
    expect(d.payloads[1].thread_name).toBeUndefined();
    expect(d.payloads[2].embeds).toEqual([{ title: "요약" }]);
    expect(d.payloads[0].embeds).toBeUndefined();
  });

  it("너무 길면 413", () => {
    expectError(() => buildFromRelayMessage(agent(), { content: "x".repeat(10_500) }), 413, "content_too_long");
  });

  it("embed 제한을 지킨다", () => {
    expectError(() => buildFromRelayMessage(agent(), { embeds: Array.from({ length: 11 }, () => ({ title: "t" })) }), 400, "too_long");
    expectError(
      () => buildFromRelayMessage(agent(), { embeds: [{ description: "x".repeat(4000) }, { description: "x".repeat(2500) }] }),
      400,
      "too_long",
    );
    expectError(() => buildFromRelayMessage(agent(), { embeds: [{ color: "red" }] }), 400);
    expectError(() => buildFromRelayMessage(agent(), { embeds: [{ image: { url: "javascript:x" } }] }), 400);
  });

  it("빈 메시지와 잘못된 입력을 거부한다", () => {
    expectError(() => buildFromRelayMessage(agent(), {}), 400, "empty_message");
    expectError(() => buildFromRelayMessage(agent(), []), 400, "invalid_body");
    expectError(() => buildFromRelayMessage(agent(), { content: 5 }), 400);
    expectError(() => buildFromRelayMessage(agent(), { content: "x", level: "fatal" }), 400);
    expectError(() => buildFromRelayMessage(agent(), { content: "x", threadId: "abc" }), 400);
    expectError(() => buildFromRelayMessage(agent(), { content: "x", threadId: "123456789012345678", threadName: "t" }), 400);
  });

  it("silent는 알림 끔 플래그, threadId는 그대로 전달", () => {
    const d = buildFromRelayMessage(agent(), { content: "x", silent: true, threadId: "123456789012345678" });
    expect(d.payloads[0].flags).toBe(4096);
    expect(d.threadId).toBe("123456789012345678");
  });
});

describe("buildFromDiscordPayload", () => {
  it("디스코드 형식을 받아 이름·아바타를 덮어쓴다", () => {
    const d = buildFromDiscordPayload(
      agent(),
      { content: "hi", username: "사칭", avatar_url: "https://evil", embeds: [{ title: "t" }], flags: 4096 },
      new URLSearchParams("channel=alerts&thread_id=123456789012345678"),
    );
    expect(d.channel).toBe("alerts");
    expect(d.threadId).toBe("123456789012345678");
    expect(d.payloads[0]).toMatchObject({ username: "Claude", avatar_url: "https://example.com/claude.png", flags: 4096 });
  });
});
