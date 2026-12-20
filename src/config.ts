/** 에이전트 설정 파싱과 검증. */

export interface AgentConfig {
  /** 설정 키 (예: "claude"). */
  id: string;
  /** 디스코드에 보일 이름. */
  name: string;
  /** 디스코드에 보일 아바타 이미지 URL. */
  avatarUrl?: string;
  /** 에이전트 토큰의 SHA-256 (소문자 hex 64자). 토큰 원문은 저장하지 않는다. */
  tokenSha256: string;
  /** 이 에이전트가 보낼 수 있는 채널 이름 목록. */
  channels: string[];
  /** channel을 생략했을 때 쓰는 채널. */
  defaultChannel: string;
  /** true면 사용자·역할 멘션을 허용한다. @everyone/@here는 항상 막는다. */
  allowMentions: boolean;
}

export type AgentsInput = string | Record<string, unknown> | undefined;

const CHANNEL_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

export class ConfigError extends Error {}

export function isValidChannelName(name: string): boolean {
  return CHANNEL_RE.test(name);
}

/** 채널 이름 → 웹훅 URL을 담은 시크릿 이름. "dev-log" → "WEBHOOK_DEV_LOG" */
export function webhookSecretName(channel: string): string {
  return "WEBHOOK_" + channel.toUpperCase().replace(/-/g, "_");
}

export function parseAgents(input: AgentsInput): AgentConfig[] {
  if (input === undefined || input === null || input === "") {
    throw new ConfigError("AGENTS 설정이 비어 있어요");
  }
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new ConfigError("AGENTS가 올바른 JSON이 아니에요");
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ConfigError("AGENTS는 { 에이전트ID: 설정 } 형태의 객체여야 해요");
  }

  const agents: AgentConfig[] = [];
  const seenHashes = new Set<string>();
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) {
      throw new ConfigError(`에이전트 ${id}: 설정이 객체가 아니에요`);
    }
    const v = value as Record<string, unknown>;
    const name = v.name;
    if (typeof name !== "string" || name.trim() === "" || name.length > 80) {
      throw new ConfigError(`에이전트 ${id}: name은 1~80자 문자열이어야 해요`);
    }
    if (/discord|clyde/i.test(name)) {
      // 디스코드는 이런 이름의 웹훅 username을 거부한다.
      throw new ConfigError(`에이전트 ${id}: 디스코드가 name에 "discord"나 "clyde"를 허용하지 않아요`);
    }
    const tokenSha256 = typeof v.tokenSha256 === "string" ? v.tokenSha256.toLowerCase() : "";
    if (!HASH_RE.test(tokenSha256)) {
      throw new ConfigError(`에이전트 ${id}: tokenSha256은 64자 hex여야 해요 (npm run token 으로 만들 수 있어요)`);
    }
    if (seenHashes.has(tokenSha256)) {
      throw new ConfigError(`에이전트 ${id}: 다른 에이전트와 같은 토큰을 쓰고 있어요`);
    }
    seenHashes.add(tokenSha256);

    const channels = v.channels;
    if (!Array.isArray(channels) || channels.length === 0) {
      throw new ConfigError(`에이전트 ${id}: channels는 비어 있지 않은 배열이어야 해요`);
    }
    for (const c of channels) {
      if (typeof c !== "string" || !isValidChannelName(c)) {
        throw new ConfigError(`에이전트 ${id}: 채널 이름 ${String(c)}이(가) 올바르지 않아요 (소문자, 숫자, -, _ 만)`);
      }
    }
    const defaultChannel = v.defaultChannel ?? channels[0];
    if (typeof defaultChannel !== "string" || !channels.includes(defaultChannel)) {
      throw new ConfigError(`에이전트 ${id}: defaultChannel은 channels 안에 있어야 해요`);
    }
    let avatarUrl: string | undefined;
    if (v.avatarUrl !== undefined) {
      if (typeof v.avatarUrl !== "string" || !/^https:\/\//.test(v.avatarUrl)) {
        throw new ConfigError(`에이전트 ${id}: avatarUrl은 https:// 로 시작해야 해요`);
      }
      avatarUrl = v.avatarUrl;
    }
    agents.push({
      id,
      name: name.trim(),
      avatarUrl,
      tokenSha256,
      channels: channels as string[],
      defaultChannel,
      allowMentions: v.allowMentions === true,
    });
  }
  if (agents.length === 0) throw new ConfigError("AGENTS에 에이전트가 하나도 없어요");
  return agents;
}
