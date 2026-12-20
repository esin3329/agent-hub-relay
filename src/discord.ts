/** 디스코드 웹훅 전송과 속도 제한 처리. 한 채널(웹훅)마다 인스턴스 하나를 쓴다. */
import type { WebhookPayload } from "./message";

export interface SenderDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface SenderOptions {
  /** 429나 5xx일 때 다시 시도할 최대 횟수. */
  maxRetries: number;
  /** 이보다 오래 기다려야 하면 기다리지 않고 RateLimitedError를 던진다. */
  maxWaitMs: number;
}

export const DEFAULT_SENDER_OPTIONS: SenderOptions = { maxRetries: 3, maxWaitMs: 15_000 };

export class RateLimitedError extends Error {
  constructor(public retryAfterMs: number) {
    super(`디스코드 속도 제한: ${Math.ceil(retryAfterMs / 1000)}초 뒤에 다시 시도해 주세요`);
  }
}

export class DiscordError extends Error {
  constructor(
    public status: number,
    public detail: string,
  ) {
    super(`디스코드가 ${status} 응답을 줬어요: ${detail}`);
  }
}

export interface SendResult {
  messageId?: string;
  channelId?: string;
}

export class DiscordSender {
  private remaining = Number.POSITIVE_INFINITY;
  private resetAt = 0;

  constructor(
    private deps: SenderDeps,
    private opts: SenderOptions = DEFAULT_SENDER_OPTIONS,
  ) {}

  /** 버킷이 비어 있으면 리셋까지 기다린다. */
  private async waitForBucket(): Promise<void> {
    if (this.remaining > 0) return;
    const wait = this.resetAt - this.deps.now();
    if (wait <= 0) {
      this.remaining = Number.POSITIVE_INFINITY;
      return;
    }
    if (wait > this.opts.maxWaitMs) throw new RateLimitedError(wait);
    await this.deps.sleep(wait);
    this.remaining = Number.POSITIVE_INFINITY;
  }

  private readHeaders(res: Response): void {
    const remaining = res.headers.get("x-ratelimit-remaining");
    const resetAfter = res.headers.get("x-ratelimit-reset-after");
    if (remaining !== null && !Number.isNaN(Number(remaining))) this.remaining = Number(remaining);
    if (resetAfter !== null && !Number.isNaN(Number(resetAfter))) {
      this.resetAt = this.deps.now() + Math.ceil(Number(resetAfter) * 1000);
    }
  }

  async send(webhookUrl: string, payload: WebhookPayload, threadId?: string): Promise<SendResult> {
    const url = new URL(webhookUrl);
    url.searchParams.set("wait", "true");
    if (threadId) url.searchParams.set("thread_id", threadId);

    for (let attempt = 0; ; attempt++) {
      await this.waitForBucket();
      let res: Response;
      try {
        res = await this.deps.fetch(url.toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        if (attempt < this.opts.maxRetries) {
          await this.deps.sleep(500 * 2 ** attempt);
          continue;
        }
        throw new DiscordError(0, `네트워크 오류: ${(err as Error).message}`);
      }
      this.readHeaders(res);

      if (res.ok) {
        if (res.status === 204) return {};
        const data = (await res.json().catch(() => ({}))) as { id?: string; channel_id?: string };
        return { messageId: data.id, channelId: data.channel_id };
      }

      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { retry_after?: number; global?: boolean };
        const header = Number(res.headers.get("retry-after"));
        const retryAfterSec = typeof data.retry_after === "number" ? data.retry_after : header || 1;
        const waitMs = Math.ceil(retryAfterSec * 1000);
        if (attempt >= this.opts.maxRetries || waitMs > this.opts.maxWaitMs) throw new RateLimitedError(waitMs);
        await this.deps.sleep(waitMs);
        this.remaining = Number.POSITIVE_INFINITY;
        continue;
      }

      if (res.status >= 500 && attempt < this.opts.maxRetries) {
        await this.deps.sleep(500 * 2 ** attempt);
        continue;
      }

      const text = await res.text().catch(() => "");
      throw new DiscordError(res.status, text.slice(0, 300));
    }
  }
}
