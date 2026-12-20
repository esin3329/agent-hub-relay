import { sha256Hex } from "../src/auth";
import type { AgentConfig } from "../src/config";

export const TOKEN_A = "ahr_claude_test-token-aaaaaaaaaaaaaaaa";
export const TOKEN_B = "ahr_monitor_test-token-bbbbbbbbbbbbbbbb";

export async function agentsConfig(): Promise<Record<string, unknown>> {
  return {
    claude: {
      name: "Claude",
      avatarUrl: "https://example.com/claude.png",
      tokenSha256: await sha256Hex(TOKEN_A),
      channels: ["general", "alerts"],
      defaultChannel: "general",
    },
    monitor: {
      name: "홈서버 감시",
      tokenSha256: await sha256Hex(TOKEN_B),
      channels: ["alerts"],
      allowMentions: true,
    },
  };
}

export function agent(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    id: "claude",
    name: "Claude",
    avatarUrl: "https://example.com/claude.png",
    tokenSha256: "a".repeat(64),
    channels: ["general", "alerts"],
    defaultChannel: "general",
    allowMentions: false,
    ...overrides,
  };
}
