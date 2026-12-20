import { describe, expect, it } from "vitest";
import type { WebhookPayload } from "../src/message";
import { ChannelQueueCore, QueueFullError } from "../src/queue-core";

const HOOK = "https://discord.com/api/webhooks/123/abc";
const p = (content: string): WebhookPayload => ({ content, username: "A", allowed_mentions: { parse: [] } });

function core(maxPending = 20, failOn?: string) {
  const sent: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const q = new ChannelQueueCore(
    {
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight--;
        const content = JSON.parse(String(init?.body)).content as string;
        if (content === failOn) return new Response("bad", { status: 400 });
        sent.push(content);
        return new Response(JSON.stringify({ id: content }), { status: 200 });
      }) as typeof fetch,
      sleep: async () => {},
      now: () => 0,
    },
    maxPending,
  );
  return { q, sent, maxInFlight: () => maxInFlight };
}

describe("ChannelQueueCore", () => {
  it("동시에 들어와도 한 번에 하나씩, 들어온 순서대로 보낸다", async () => {
    const c = core();
    const results = await Promise.all([
      c.q.enqueue(HOOK, [p("a1"), p("a2")]),
      c.q.enqueue(HOOK, [p("b1")]),
      c.q.enqueue(HOOK, [p("c1")]),
    ]);
    expect(c.sent).toEqual(["a1", "a2", "b1", "c1"]);
    expect(c.maxInFlight()).toBe(1);
    expect(results[0].map((r) => r.messageId)).toEqual(["a1", "a2"]);
  });

  it("밀린 요청이 너무 많으면 거부한다", async () => {
    const c = core(2);
    const a = c.q.enqueue(HOOK, [p("a")]);
    const b = c.q.enqueue(HOOK, [p("b")]);
    await expect(c.q.enqueue(HOOK, [p("c")])).rejects.toBeInstanceOf(QueueFullError);
    await Promise.all([a, b]);
    expect(c.q.depth).toBe(0);
    await c.q.enqueue(HOOK, [p("d")]);
    expect(c.sent).toEqual(["a", "b", "d"]);
  });

  it("앞 요청이 실패해도 다음 요청은 보낸다", async () => {
    const c = core(20, "bad");
    const first = c.q.enqueue(HOOK, [p("bad")]);
    const second = c.q.enqueue(HOOK, [p("ok")]);
    await expect(first).rejects.toThrow();
    await second;
    expect(c.sent).toEqual(["ok"]);
  });
});
