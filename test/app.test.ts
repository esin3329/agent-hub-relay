import { beforeEach, describe, expect, it } from "vitest";
import { handleRequest, type Deliverer, type DeliveryOutcome, type Env } from "../src/app";
import type { Delivery } from "../src/message";
import { agentsConfig, TOKEN_A, TOKEN_B } from "./helpers";

const HOOK_GENERAL = "https://discord.com/api/webhooks/111111111111111111/tokenGeneral";
const HOOK_ALERTS = "https://discord.com/api/webhooks/222222222222222222/tokenAlerts";

class FakeDeliverer implements Deliverer {
  calls: Array<{ webhookUrl: string; delivery: Delivery }> = [];
  outcome: DeliveryOutcome = { ok: true, messageIds: ["42"] };
  async deliver(webhookUrl: string, delivery: Delivery) {
    this.calls.push({ webhookUrl, delivery });
    return this.outcome;
  }
}

let env: Env;
let deliverer: FakeDeliverer;

beforeEach(async () => {
  env = { AGENTS: await agentsConfig(), WEBHOOK_GENERAL: HOOK_GENERAL, WEBHOOK_ALERTS: HOOK_ALERTS };
  deliverer = new FakeDeliverer();
});

function call(path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body) headers.set("content-type", "application/json");
  return handleRequest(new Request(`https://relay.example${path}`, { ...init, headers }), env, deliverer);
}

const post = (path: string, body: unknown, token?: string) =>
  call(path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), token });

describe("handleRequest", () => {
  it("상태 확인", async () => {
    const res = await call("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "agent-hub-relay" });
  });

  it("토큰이 없거나 틀리면 401", async () => {
    expect((await post("/v1/messages", { content: "x" })).status).toBe(401);
    expect((await post("/v1/messages", { content: "x" }, "wrong-token-wrong-token")).status).toBe(401);
    expect(deliverer.calls).toHaveLength(0);
  });

  it("/v1/me는 내 에이전트 정보를 준다", async () => {
    const res = await call("/v1/me", { token: TOKEN_B });
    expect(await res.json()).toEqual({ ok: true, agent: "monitor", name: "홈서버 감시", channels: ["alerts"], defaultChannel: "alerts" });
  });

  it("메시지를 받아 해당 채널 웹훅으로 넘긴다", async () => {
    const res = await post("/v1/messages", { content: "안녕하세요", channel: "alerts" }, TOKEN_A);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, agent: "claude", channel: "alerts", messageIds: ["42"] });
    expect(deliverer.calls[0].webhookUrl).toBe(HOOK_ALERTS);
    expect(deliverer.calls[0].delivery.payloads[0]).toMatchObject({ username: "Claude", content: "안녕하세요" });
  });

  it("허용 안 된 채널은 403", async () => {
    const res = await post("/v1/messages", { content: "x", channel: "general" }, TOKEN_B);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("channel_not_allowed");
  });

  it("웹훅 시크릿이 없으면 503", async () => {
    delete env.WEBHOOK_ALERTS;
    const res = await post("/v1/messages", { content: "x" }, TOKEN_B);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain("WEBHOOK_ALERTS");
  });

  it("디스코드 웹훅 주소가 아니면 쓰지 않는다", async () => {
    env.WEBHOOK_GENERAL = "https://evil.example/api/webhooks/1/x";
    expect((await post("/v1/messages", { content: "x" }, TOKEN_A)).status).toBe(503);
  });

  it("속도 제한이면 429와 Retry-After", async () => {
    deliverer.outcome = { ok: false, kind: "rate_limited", retryAfterMs: 2300, message: "잠시 뒤에" };
    const res = await post("/v1/messages", { content: "x" }, TOKEN_A);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3");
  });

  it("큐가 꽉 차면 429", async () => {
    deliverer.outcome = { ok: false, kind: "queue_full", message: "많아요" };
    expect((await post("/v1/messages", { content: "x" }, TOKEN_A)).status).toBe(429);
  });

  it("디스코드 오류는 502", async () => {
    deliverer.outcome = { ok: false, kind: "discord_error", status: 404, message: "Unknown Webhook" };
    expect((await post("/v1/messages", { content: "x" }, TOKEN_A)).status).toBe(502);
  });

  it("잘못된 JSON, 너무 큰 본문, 없는 경로, 메서드", async () => {
    expect((await post("/v1/messages", "{oops", TOKEN_A)).status).toBe(400);
    expect((await post("/v1/messages", { content: "x".repeat(70_000) }, TOKEN_A)).status).toBe(413);
    expect((await call("/nope")).status).toBe(404);
    expect((await call("/v1/messages", { token: TOKEN_A })).status).toBe(405);
    expect((await call(`/discord/${TOKEN_A}`)).status).toBe(405);
  });

  it("설정이 깨져 있으면 500 (상태 확인은 계속 된다)", async () => {
    env.AGENTS = "{broken";
    expect((await post("/v1/messages", { content: "x" }, TOKEN_A)).status).toBe(500);
    expect((await call("/health")).status).toBe(200);
  });

  it("/discord/:token 은 디스코드 웹훅 형식을 받는다", async () => {
    const res = await post(`/discord/${TOKEN_A}?channel=alerts`, { content: "CI 실패", username: "사칭" });
    expect(res.status).toBe(200);
    expect(deliverer.calls[0].webhookUrl).toBe(HOOK_ALERTS);
    expect(deliverer.calls[0].delivery.payloads[0].username).toBe("Claude");
    expect((await post(`/discord/not-a-real-token-xxxxxxxx`, { content: "x" })).status).toBe(401);
  });
});
