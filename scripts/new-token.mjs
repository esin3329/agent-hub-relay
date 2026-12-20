#!/usr/bin/env node
// 에이전트 토큰을 새로 만들고, wrangler.jsonc에 넣을 SHA-256을 함께 출력해요.
// 사용법: npm run token -- <에이전트ID>
import { createHash, randomBytes } from "node:crypto";

const id = process.argv[2] ?? "agent";
const token = `ahr_${id}_${randomBytes(24).toString("base64url")}`;
const hash = createHash("sha256").update(token).digest("hex");

console.log(`에이전트: ${id}`);
console.log(`토큰 (에이전트에게만 주고, 다시 볼 수 없으니 바로 저장하세요):\n  ${token}`);
console.log(`wrangler.jsonc 의 AGENTS.${id}.tokenSha256 에 넣을 값:\n  ${hash}`);
