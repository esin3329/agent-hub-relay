/** 에이전트 요청을 검증하고 디스코드 웹훅 페이로드로 바꾼다. */
import type { AgentConfig } from "./config";

export const LIMITS = {
  content: 2000,
  maxParts: 5,
  embeds: 10,
  embedTitle: 256,
  embedDescription: 4096,
  fields: 25,
  fieldName: 256,
  fieldValue: 1024,
  footer: 2048,
  author: 256,
  embedTotal: 6000,
  threadName: 100,
} as const;

export type Level = "info" | "success" | "warning" | "error";

export const LEVEL_COLORS: Record<Level, number> = {
  info: 0x3b82f6,
  success: 0x22c55e,
  warning: 0xf59e0b,
  error: 0xef4444,
};

export interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  timestamp?: string;
  footer?: { text: string; icon_url?: string };
  author?: { name: string; url?: string; icon_url?: string };
  image?: { url: string };
  thumbnail?: { url: string };
  fields?: EmbedField[];
}

/** 중계 서버의 기본 요청 형식 (POST /v1/messages). */
export interface RelayMessage {
  content?: string;
  channel?: string;
  title?: string;
  level?: Level;
  url?: string;
  fields?: EmbedField[];
  embeds?: DiscordEmbed[];
  threadId?: string;
  threadName?: string;
  silent?: boolean;
}

export interface WebhookPayload {
  content?: string;
  username: string;
  avatar_url?: string;
  embeds?: DiscordEmbed[];
  allowed_mentions: { parse: string[] };
  thread_name?: string;
  flags?: number;
}

export interface Delivery {
  channel: string;
  threadId?: string;
  payloads: WebhookPayload[];
}

export class RequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const SUPPRESS_NOTIFICATIONS = 1 << 12;

function bad(code: string, message: string): never {
  throw new RequestError(400, code, message);
}

function optString(obj: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") bad("invalid_field", `${key}은(는) 문자열이어야 해요`);
  if (v.length > max) bad("too_long", `${key}은(는) ${max}자까지예요`);
  return v;
}

function httpsUrl(v: unknown, key: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !/^https?:\/\//.test(v) || v.length > 2048) {
    bad("invalid_field", `${key}은(는) http(s) URL이어야 해요`);
  }
  return v;
}

function validateFields(input: unknown, where: string): EmbedField[] | undefined {
  if (input === undefined || input === null) return undefined;
  if (!Array.isArray(input)) bad("invalid_field", `${where}.fields는 배열이어야 해요`);
  if (input.length > LIMITS.fields) bad("too_long", `${where}.fields는 ${LIMITS.fields}개까지예요`);
  return input.map((f, i) => {
    if (typeof f !== "object" || f === null) bad("invalid_field", `${where}.fields[${i}]가 객체가 아니에요`);
    const o = f as Record<string, unknown>;
    const name = optString(o, "name", LIMITS.fieldName);
    const value = optString(o, "value", LIMITS.fieldValue);
    if (!name || !value) bad("invalid_field", `${where}.fields[${i}]에 name과 value가 필요해요`);
    return { name, value, ...(o.inline === true ? { inline: true } : {}) };
  });
}

/** 받은 embed에서 알려진 필드만 골라 검증한다. */
export function sanitizeEmbed(input: unknown, where = "embeds[0]"): DiscordEmbed {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    bad("invalid_field", `${where}가 객체가 아니에요`);
  }
  const o = input as Record<string, unknown>;
  const e: DiscordEmbed = {};
  const title = optString(o, "title", LIMITS.embedTitle);
  if (title) e.title = title;
  const description = optString(o, "description", LIMITS.embedDescription);
  if (description) e.description = description;
  const url = httpsUrl(o.url, `${where}.url`);
  if (url) e.url = url;
  if (o.color !== undefined) {
    if (typeof o.color !== "number" || !Number.isInteger(o.color) || o.color < 0 || o.color > 0xffffff) {
      bad("invalid_field", `${where}.color는 0~16777215 정수여야 해요`);
    }
    e.color = o.color;
  }
  if (o.timestamp !== undefined) {
    if (typeof o.timestamp !== "string" || Number.isNaN(Date.parse(o.timestamp))) {
      bad("invalid_field", `${where}.timestamp는 ISO 8601 시각이어야 해요`);
    }
    e.timestamp = o.timestamp;
  }
  if (o.footer !== undefined) {
    const f = o.footer as Record<string, unknown>;
    const text = typeof f === "object" && f ? optString(f, "text", LIMITS.footer) : undefined;
    if (!text) bad("invalid_field", `${where}.footer.text가 필요해요`);
    e.footer = { text, ...(f.icon_url ? { icon_url: httpsUrl(f.icon_url, `${where}.footer.icon_url`) } : {}) };
  }
  if (o.author !== undefined) {
    const a = o.author as Record<string, unknown>;
    const name = typeof a === "object" && a ? optString(a, "name", LIMITS.author) : undefined;
    if (!name) bad("invalid_field", `${where}.author.name이 필요해요`);
    e.author = {
      name,
      ...(a.url ? { url: httpsUrl(a.url, `${where}.author.url`) } : {}),
      ...(a.icon_url ? { icon_url: httpsUrl(a.icon_url, `${where}.author.icon_url`) } : {}),
    };
  }
  for (const key of ["image", "thumbnail"] as const) {
    if (o[key] !== undefined) {
      const img = o[key] as Record<string, unknown>;
      const u = typeof img === "object" && img ? httpsUrl(img.url, `${where}.${key}.url`) : undefined;
      if (!u) bad("invalid_field", `${where}.${key}.url이 필요해요`);
      e[key] = { url: u };
    }
  }
  const fields = validateFields(o.fields, where);
  if (fields) e.fields = fields;
  return e;
}

export function embedLength(e: DiscordEmbed): number {
  let n = (e.title?.length ?? 0) + (e.description?.length ?? 0);
  n += e.footer?.text.length ?? 0;
  n += e.author?.name.length ?? 0;
  for (const f of e.fields ?? []) n += f.name.length + f.value.length;
  return n;
}

/** 2000자 제한에 맞춰 줄바꿈 → 공백 → 강제 순으로 자른다. */
export function splitContent(text: string, limit: number = LIMITS.content): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    // 서로게이트 쌍(이모지 등) 중간에서 자르지 않는다.
    const code = rest.charCodeAt(cut - 1);
    if (cut === limit && code >= 0xd800 && code <= 0xdbff) cut -= 1;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).replace(/^[\n ]/, "");
  }
  if (rest.length > 0) parts.push(rest);
  return parts.filter((p) => p.length > 0);
}

export function resolveChannel(agent: AgentConfig, requested: unknown): string {
  if (requested === undefined || requested === null || requested === "") return agent.defaultChannel;
  if (typeof requested !== "string") bad("invalid_field", "channel은 문자열이어야 해요");
  if (!agent.channels.includes(requested)) {
    throw new RequestError(403, "channel_not_allowed", `${agent.id}은(는) ${requested} 채널에 보낼 수 없어요`);
  }
  return requested;
}

function threadIdFrom(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !/^\d{17,20}$/.test(v)) bad("invalid_field", "threadId는 디스코드 ID(숫자)여야 해요");
  return v;
}

function finalize(
  agent: AgentConfig,
  content: string | undefined,
  embeds: DiscordEmbed[],
  opts: { threadName?: string; silent?: boolean },
): WebhookPayload[] {
  if (embeds.length > LIMITS.embeds) bad("too_long", `embeds는 ${LIMITS.embeds}개까지예요`);
  const total = embeds.reduce((n, e) => n + embedLength(e), 0);
  if (total > LIMITS.embedTotal) bad("too_long", `embed 글자 수 합계는 ${LIMITS.embedTotal}자까지예요`);

  const parts = content ? splitContent(content) : [];
  if (parts.length > LIMITS.maxParts) {
    throw new RequestError(
      413,
      "content_too_long",
      `내용이 너무 길어요 (메시지 ${LIMITS.maxParts}개, 약 ${LIMITS.maxParts * LIMITS.content}자까지)`,
    );
  }
  if (parts.length === 0 && embeds.length === 0) bad("empty_message", "content나 embed 중 하나는 있어야 해요");

  const base = {
    username: agent.name,
    ...(agent.avatarUrl ? { avatar_url: agent.avatarUrl } : {}),
    allowed_mentions: { parse: agent.allowMentions ? ["users", "roles"] : [] },
    ...(opts.silent ? { flags: SUPPRESS_NOTIFICATIONS } : {}),
  };
  const count = Math.max(parts.length, 1);
  const payloads: WebhookPayload[] = [];
  for (let i = 0; i < count; i++) {
    const p: WebhookPayload = { ...base };
    if (parts[i]) p.content = parts[i];
    if (i === count - 1 && embeds.length > 0) p.embeds = embeds;
    // 포럼 채널의 새 글 제목은 첫 메시지에만 붙는다.
    if (i === 0 && opts.threadName) p.thread_name = opts.threadName;
    payloads.push(p);
  }
  return payloads;
}

/** POST /v1/messages 요청을 Delivery로 바꾼다. */
export function buildFromRelayMessage(agent: AgentConfig, body: unknown): Delivery {
  if (typeof body !== "object" || body === null || Array.isArray(body)) bad("invalid_body", "JSON 객체를 보내 주세요");
  const b = body as Record<string, unknown>;
  const channel = resolveChannel(agent, b.channel);
  const content = optString(b, "content", LIMITS.content * LIMITS.maxParts * 2);
  const title = optString(b, "title", LIMITS.embedTitle);
  const threadName = optString(b, "threadName", LIMITS.threadName);
  const threadId = threadIdFrom(b.threadId);
  if (threadId && threadName) bad("invalid_field", "threadId와 threadName은 함께 쓸 수 없어요");

  let level: Level | undefined;
  if (b.level !== undefined) {
    if (typeof b.level !== "string" || !(b.level in LEVEL_COLORS)) {
      bad("invalid_field", "level은 info, success, warning, error 중 하나예요");
    }
    level = b.level as Level;
  }
  const url = httpsUrl(b.url, "url");
  const fields = validateFields(b.fields, "message");

  const embeds: DiscordEmbed[] = [];
  let plain = content;
  if (title !== undefined || level !== undefined || fields !== undefined || url !== undefined) {
    // 카드 모드: content는 embed 본문으로 들어간다.
    if (content && content.length > LIMITS.embedDescription) {
      bad("too_long", `title/level을 쓸 때 content는 ${LIMITS.embedDescription}자까지예요`);
    }
    const card: DiscordEmbed = { color: LEVEL_COLORS[level ?? "info"], timestamp: new Date().toISOString() };
    if (title) card.title = title;
    if (content) card.description = content;
    if (url) card.url = url;
    if (fields) card.fields = fields;
    embeds.push(card);
    plain = undefined;
  }
  if (b.embeds !== undefined) {
    if (!Array.isArray(b.embeds)) bad("invalid_field", "embeds는 배열이어야 해요");
    b.embeds.forEach((e, i) => embeds.push(sanitizeEmbed(e, `embeds[${i}]`)));
  }
  const payloads = finalize(agent, plain, embeds, { threadName, silent: b.silent === true });
  return { channel, threadId, payloads };
}

/**
 * 디스코드 웹훅 형식 그대로 보내는 도구용 (POST /discord/:token).
 * username과 avatar_url은 무시하고 등록된 에이전트 값으로 덮어쓴다.
 */
export function buildFromDiscordPayload(agent: AgentConfig, body: unknown, query: URLSearchParams): Delivery {
  if (typeof body !== "object" || body === null || Array.isArray(body)) bad("invalid_body", "JSON 객체를 보내 주세요");
  const b = body as Record<string, unknown>;
  const channel = resolveChannel(agent, query.get("channel") ?? undefined);
  const threadId = threadIdFrom(query.get("thread_id") ?? undefined);
  const content = optString(b, "content", LIMITS.content * LIMITS.maxParts * 2);
  const threadName = optString(b, "thread_name", LIMITS.threadName);
  if (threadId && threadName) bad("invalid_field", "thread_id와 thread_name은 함께 쓸 수 없어요");
  const embeds: DiscordEmbed[] = [];
  if (b.embeds !== undefined) {
    if (!Array.isArray(b.embeds)) bad("invalid_field", "embeds는 배열이어야 해요");
    b.embeds.forEach((e, i) => embeds.push(sanitizeEmbed(e, `embeds[${i}]`)));
  }
  const silent = typeof b.flags === "number" && (b.flags & SUPPRESS_NOTIFICATIONS) !== 0;
  const payloads = finalize(agent, content, embeds, { threadName, silent });
  return { channel, threadId, payloads };
}
