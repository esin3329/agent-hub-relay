import type { AgentConfig } from "./config";

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 길이가 같은 두 문자열을 시간 차이 없이 비교한다. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 토큰으로 에이전트를 찾는다. 모든 에이전트와 비교해서 어느 쪽이 맞았는지 시간으로 드러나지 않게 한다. */
export async function findAgentByToken(token: string, agents: AgentConfig[]): Promise<AgentConfig | null> {
  if (!token || token.length < 16 || token.length > 512) return null;
  const hash = await sha256Hex(token);
  let found: AgentConfig | null = null;
  for (const agent of agents) {
    if (timingSafeEqual(hash, agent.tokenSha256)) found = agent;
  }
  return found;
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1] : null;
}
