import { describe, expect, it, vi } from "vitest";
import { DiscordError, DiscordSender, RateLimitedError } from "../src/discord";
import type { WebhookPayload } from "../src/message";

const HOOK = "https://discord.com/api/webhooks/123/abc";
const payload: WebhookPayload = { content: "hi", username: "Claude", allowed_mentions: { parse: [] } };

function harness(responses: Array<() => Response>) {
  let clock = 1_000_000;
  const calls: string[] = [];
  const sleeps: number[] = [];
  const fetch = vi.fn(async (url: RequestInfo | URL) => {
    calls.push(String(url));
    const next = responses.shift();
    if (!next) throw new Error("응답이 더 없어요");
    return next();
  });
  const sender = new DiscordSender(
    {
      fetch: fetch as unknown as typeof globalThis.fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
    },
    { maxRetries: 3, maxWaitMs: 15_000 },
  );
  return { sender, calls, sleeps, fetch, advance: (ms: number) => (clock += ms) };
}

const ok = (headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify({ id: "999", channel_id: "555" }), { status: 200, headers });
const limited = (retryAfter: number) => () =>
  new Response(JSON.stringify({ retry_after: retryAfter, global: false }), { status: 429 });

describe("DiscordSender", () => {
  it("wait=true로 보내고 메시지 ID를 돌려준다", async () => {
    const h = harness([ok()]);
    expect(await h.sender.send(HOOK, payload, "777")).toEqual({ messageId: "999", channelId: "555" });
    const url = new URL(h.calls[0]);
    expect(url.searchParams.get("wait")).toBe("true");
    expect(url.searchParams.get("thread_id")).toBe("777");
  });

  it("429면 retry_after만큼 기다렸다 다시 보낸다", async () => {
    const h = harness([limited(1.25), ok()]);
    await h.sender.send(HOOK, payload);
    expect(h.sleeps).toEqual([1250]);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it("너무 오래 기다려야 하면 RateLimitedError", async () => {
    const h = harness([limited(60)]);
    await expect(h.sender.send(HOOK, payload)).rejects.toBeInstanceOf(RateLimitedError);
    expect(h.sleeps).toEqual([]);
  });

  it("버킷이 비면 리셋까지 미리 기다린다", async () => {
    const h = harness([ok({ "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "1.5" }), ok()]);
    await h.sender.send(HOOK, payload);
    await h.sender.send(HOOK, payload);
    expect(h.sleeps).toEqual([1500]);
  });

  it("리셋 시간이 지났으면 기다리지 않는다", async () => {
    const h = harness([ok({ "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "1" }), ok()]);
    await h.sender.send(HOOK, payload);
    h.advance(2000);
    await h.sender.send(HOOK, payload);
    expect(h.sleeps).toEqual([]);
  });

  it("5xx는 다시 시도한다", async () => {
    const h = harness([() => new Response("oops", { status: 502 }), ok()]);
    await h.sender.send(HOOK, payload);
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it("4xx는 다시 시도하지 않고 DiscordError", async () => {
    const h = harness([() => new Response('{"message":"Unknown Webhook"}', { status: 404 })]);
    const err = await h.sender.send(HOOK, payload).catch((e) => e);
    expect(err).toBeInstanceOf(DiscordError);
    expect(err.status).toBe(404);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it("429가 계속되면 재시도 횟수 뒤에 포기한다", async () => {
    const h = harness([limited(1), limited(1), limited(1), limited(1)]);
    await expect(h.sender.send(HOOK, payload)).rejects.toBeInstanceOf(RateLimitedError);
    expect(h.fetch).toHaveBeenCalledTimes(4);
  });
});
