/** Cloudflare Worker 진입점. 채널마다 Durable Object 하나가 전송 순서와 속도 제한을 맡는다. */
import { DurableObject } from "cloudflare:workers";
import { handleRequest, type Deliverer, type DeliveryOutcome, type Env as AppEnv } from "./app";
import { DiscordError, RateLimitedError } from "./discord";
import type { Delivery } from "./message";
import { ChannelQueueCore, QueueFullError } from "./queue-core";

export interface Env extends AppEnv {
  CHANNEL_QUEUE: DurableObjectNamespace<ChannelQueue>;
}

export class ChannelQueue extends DurableObject<Env> {
  private core = new ChannelQueueCore({
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  });

  async deliver(webhookUrl: string, delivery: Delivery): Promise<DeliveryOutcome> {
    try {
      const results = await this.core.enqueue(webhookUrl, delivery.payloads, delivery.threadId);
      return { ok: true, messageIds: results.map((r) => r.messageId).filter((id): id is string => !!id) };
    } catch (err) {
      if (err instanceof RateLimitedError) return { ok: false, kind: "rate_limited", retryAfterMs: err.retryAfterMs, message: err.message };
      if (err instanceof QueueFullError) return { ok: false, kind: "queue_full", message: err.message };
      if (err instanceof DiscordError) return { ok: false, kind: "discord_error", status: err.status, message: err.message };
      return { ok: false, kind: "discord_error", status: 0, message: (err as Error).message };
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const deliverer: Deliverer = {
      deliver(webhookUrl, delivery) {
        // 같은 채널은 항상 같은 Durable Object로 간다 → 웹훅 하나의 속도 제한을 한곳에서 지킨다.
        const stub = env.CHANNEL_QUEUE.get(env.CHANNEL_QUEUE.idFromName(delivery.channel));
        return stub.deliver(webhookUrl, delivery);
      },
    };
    return handleRequest(request, env, deliverer);
  },
} satisfies ExportedHandler<Env>;
