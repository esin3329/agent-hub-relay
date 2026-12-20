/** 라우팅, 인증, 검증. 실제 전송은 Deliverer에 맡긴다 (운영: Durable Object, 테스트: 가짜). */
import { bearerToken, findAgentByToken } from "./auth";
import { ConfigError, parseAgents, webhookSecretName, type AgentConfig, type AgentsInput } from "./config";
import { buildFromDiscordPayload, buildFromRelayMessage, RequestError, type Delivery } from "./message";

export type DeliveryOutcome =
  | { ok: true; messageIds: string[] }
  | { ok: false; kind: "rate_limited"; retryAfterMs: number; message: string }
  | { ok: false; kind: "queue_full"; message: string }
  | { ok: false; kind: "discord_error"; status: number; message: string };

export interface Deliverer {
  deliver(webhookUrl: string, delivery: Delivery): Promise<DeliveryOutcome>;
}

export interface Env {
  AGENTS: AgentsInput;
  [key: string]: unknown;
}

const MAX_BODY_BYTES = 64 * 1024;
const WEBHOOK_URL_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;

let cachedSource: AgentsInput;
let cachedAgents: AgentConfig[] | null = null;

function loadAgents(env: Env): AgentConfig[] {
  if (cachedAgents && cachedSource === env.AGENTS) return cachedAgents;
  cachedAgents = parseAgents(env.AGENTS);
  cachedSource = env.AGENTS;
  return cachedAgents;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function error(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return json(status, { ok: false, error: code, message }, headers);
}

async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new RequestError(413, "body_too_large", "요청 본문은 64KB까지예요");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new RequestError(413, "body_too_large", "요청 본문은 64KB까지예요");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RequestError(400, "invalid_json", "본문이 올바른 JSON이 아니에요");
  }
}

function webhookFor(env: Env, channel: string): string {
  const secret = env[webhookSecretName(channel)];
  if (typeof secret !== "string" || !WEBHOOK_URL_RE.test(secret.trim())) {
    throw new RequestError(
      503,
      "channel_not_configured",
      `${channel} 채널의 웹훅이 설정되지 않았어요 (시크릿 ${webhookSecretName(channel)})`,
    );
  }
  return secret.trim();
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ t: new Date().toISOString(), ...fields }));
}

async function send(env: Env, deliverer: Deliverer, agent: AgentConfig, delivery: Delivery): Promise<Response> {
  const webhookUrl = webhookFor(env, delivery.channel);
  const outcome = await deliverer.deliver(webhookUrl, delivery);
  log({ agent: agent.id, channel: delivery.channel, parts: delivery.payloads.length, ok: outcome.ok, kind: outcome.ok ? undefined : outcome.kind });
  if (outcome.ok) {
    return json(200, { ok: true, agent: agent.id, channel: delivery.channel, messageIds: outcome.messageIds });
  }
  switch (outcome.kind) {
    case "rate_limited": {
      const sec = Math.max(1, Math.ceil(outcome.retryAfterMs / 1000));
      return error(429, "rate_limited", outcome.message, { "retry-after": String(sec) });
    }
    case "queue_full":
      return error(429, "queue_full", outcome.message, { "retry-after": "5" });
    case "discord_error":
      return error(502, "discord_error", outcome.message);
  }
}

export async function handleRequest(request: Request, env: Env, deliverer: Deliverer): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  try {
    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return json(200, { ok: true, service: "agent-hub-relay" });
    }

    let agents: AgentConfig[];
    try {
      agents = loadAgents(env);
    } catch (err) {
      if (err instanceof ConfigError) {
        log({ configError: err.message });
        return error(500, "config_error", "서버 설정 오류예요. 로그를 확인해 주세요");
      }
      throw err;
    }

    if (path === "/v1/me" || path === "/v1/messages") {
      const token = bearerToken(request);
      const agent = token ? await findAgentByToken(token, agents) : null;
      if (!agent) return error(401, "unauthorized", "Authorization: Bearer <토큰> 이 없거나 맞지 않아요", { "www-authenticate": "Bearer" });

      if (path === "/v1/me") {
        if (request.method !== "GET") return error(405, "method_not_allowed", "GET만 받아요");
        return json(200, { ok: true, agent: agent.id, name: agent.name, channels: agent.channels, defaultChannel: agent.defaultChannel });
      }
      if (request.method !== "POST") return error(405, "method_not_allowed", "POST만 받아요");
      const delivery = buildFromRelayMessage(agent, await readJson(request));
      return await send(env, deliverer, agent, delivery);
    }

    const m = /^\/discord\/([^/]+)$/.exec(path);
    if (m) {
      if (request.method !== "POST") return error(405, "method_not_allowed", "POST만 받아요");
      const agent = await findAgentByToken(decodeURIComponent(m[1]), agents);
      if (!agent) return error(401, "unauthorized", "토큰이 맞지 않아요");
      const delivery = buildFromDiscordPayload(agent, await readJson(request), url.searchParams);
      return await send(env, deliverer, agent, delivery);
    }

    return error(404, "not_found", "없는 경로예요");
  } catch (err) {
    if (err instanceof RequestError) return error(err.status, err.code, err.message);
    log({ unexpected: (err as Error).message });
    return error(500, "internal_error", "서버 내부 오류예요");
  }
}
