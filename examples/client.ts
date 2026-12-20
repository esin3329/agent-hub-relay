// TypeScript/Node 18+ 클라이언트 예시.
// RELAY_URL=... AGENT_TOKEN=... npx tsx examples/client.ts
type Level = "info" | "success" | "warning" | "error";

export async function postToHub(
  message: { content?: string; channel?: string; level?: Level; title?: string },
  opts = { url: process.env.RELAY_URL!, token: process.env.AGENT_TOKEN! },
): Promise<{ ok: boolean; messageIds?: string[] }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${opts.url.replace(/\/$/, "")}/v1/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.token}`, "content-type": "application/json" },
      body: JSON.stringify(message),
    });
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Number(res.headers.get("retry-after") ?? 5) * 1000));
      continue;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(data)}`);
    return data;
  }
  throw new Error("unreachable");
}

postToHub({ content: "TypeScript 에이전트가 보냈어요.", level: "success", title: "작업 완료" }).then(console.log);
