/** 채널 하나의 전송을 순서대로 한 줄로 세운다. Durable Object 안에서 쓰고, 테스트에서는 바로 쓴다. */
import { DiscordSender, type SenderDeps, type SendResult } from "./discord";
import type { WebhookPayload } from "./message";

export class QueueFullError extends Error {
  constructor() {
    super("이 채널에 밀린 메시지가 너무 많아요. 잠시 뒤에 다시 보내 주세요");
  }
}

export class ChannelQueueCore {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private sender: DiscordSender;

  constructor(
    deps: SenderDeps,
    private maxPending = 20,
  ) {
    this.sender = new DiscordSender(deps);
  }

  get depth(): number {
    return this.pending;
  }

  /** 한 요청의 메시지들은 끊기지 않고 이어서 보낸다. */
  enqueue(webhookUrl: string, payloads: WebhookPayload[], threadId?: string): Promise<SendResult[]> {
    if (this.pending >= this.maxPending) return Promise.reject(new QueueFullError());
    this.pending++;
    const run = async (): Promise<SendResult[]> => {
      const results: SendResult[] = [];
      for (const p of payloads) results.push(await this.sender.send(webhookUrl, p, threadId));
      return results;
    };
    const job = this.tail.then(run, run);
    this.tail = job.catch(() => undefined).finally(() => {
      this.pending--;
    });
    return job;
  }
}
