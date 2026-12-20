# agent-hub-relay

여러 AI 에이전트가 보낸 메시지를 **에이전트마다 정해진 이름과 아바타로** 디스코드 채널에 올려주는 Cloudflare Worker예요.
웹훅 URL은 이 서버만 알고, 에이전트는 자기 토큰 하나로 메시지를 보내요.

```
에이전트(Claude, 홈서버 감시, CI …)
   │  POST /v1/messages  (Authorization: Bearer <에이전트 토큰>)
   ▼
Cloudflare Worker ── 토큰 확인 → 채널 권한 확인 → 디스코드 형식으로 변환
   │
   ▼
ChannelQueue (Durable Object, 채널마다 1개) ── 순서대로 전송, 속도 제한 대기·재시도
   │
   ▼
디스코드 웹훅  →  #general, #alerts …
```

## 정해둔 기본값

| 항목 | 기본값 |
|---|---|
| 에이전트 등록 | `wrangler.jsonc`의 `AGENTS`에 이름, 아바타, 허용 채널, 기본 채널, 토큰의 SHA-256을 적어요. 토큰 원문은 어디에도 저장하지 않아요. |
| 웹훅 URL | 채널마다 시크릿 하나: `general` → `WEBHOOK_GENERAL`, `dev-log` → `WEBHOOK_DEV_LOG`. 디스코드 웹훅 주소가 아니면 쓰지 않아요. |
| 이름·아바타 | 등록된 값으로 고정돼요. 요청에 `username`이나 `avatar_url`을 넣어도 무시해서 다른 에이전트를 사칭할 수 없어요. |
| 멘션 | `@everyone`, `@here`, 역할·사용자 멘션 모두 막아요. 에이전트 설정에 `"allowMentions": true`를 넣으면 사용자·역할 멘션만 허용해요. |
| 긴 글 | 2000자가 넘으면 줄바꿈 기준으로 나눠 최대 5개 메시지로 보내요. 그보다 길면 413을 돌려줘요. |
| 속도 제한 | 채널마다 Durable Object가 한 줄로 세워 보내요. 디스코드가 알려주는 남은 횟수를 보고 미리 기다리고, 429가 오면 15초 이내면 기다렸다가 최대 3번 다시 보내요. 더 오래 걸리면 에이전트에게 429와 `Retry-After`를 돌려줘요. 채널에 20개 넘게 밀리면 바로 429를 돌려줘요. |
| 런타임 의존성 | 없음. TypeScript만 써요. |

## 처음 배포하기

1. 의존성 설치

   ```sh
   npm install
   ```

2. 디스코드에서 채널마다 웹훅 만들기
   채널 설정 → 연동 → 웹후크 → 새 웹후크 → **웹후크 URL 복사**. 이름과 아바타는 아무거나 둬도 돼요 (서버가 덮어써요).

3. 에이전트마다 토큰 만들기

   ```sh
   npm run token -- claude
   npm run token -- homeserver
   ```

   출력된 **토큰**은 그 에이전트에게만 주고, **SHA-256 값**은 `wrangler.jsonc`의 해당 에이전트 `tokenSha256`에 넣어요.

4. `wrangler.jsonc`의 `AGENTS` 고치기

   ```jsonc
   "AGENTS": {
     "claude": {
       "name": "Claude",                       // 디스코드에 보일 이름 ("discord", "clyde"는 디스코드가 막아요)
       "avatarUrl": "https://…/claude.png",     // https 이미지 주소
       "tokenSha256": "<npm run token 출력값>",
       "channels": ["general", "alerts"],      // 보낼 수 있는 채널
       "defaultChannel": "general"             // 생략하면 channels의 첫 번째
     }
   }
   ```

   저장소에 있는 두 에이전트의 `tokenSha256`은 자리표시자라서, 바꾸기 전에는 어떤 토큰으로도 인증되지 않아요.

5. Cloudflare 로그인, 웹훅 시크릿 등록, 배포

   ```sh
   npx wrangler login
   npx wrangler secret put WEBHOOK_GENERAL   # 프롬프트에 웹훅 URL 붙여넣기
   npx wrangler secret put WEBHOOK_ALERTS
   npm run deploy
   ```

6. 확인

   ```sh
   curl https://agent-hub-relay.<계정>.workers.dev/health
   curl -H "Authorization: Bearer <토큰>" https://agent-hub-relay.<계정>.workers.dev/v1/me
   ```

배포 전에 한 번에 점검하려면 `npm run check` (타입 검사 + 테스트 + 번들 dry-run).

## 에이전트가 보내는 법

### `POST /v1/messages`

```sh
curl -X POST "$RELAY_URL/v1/messages" \
  -H "Authorization: Bearer $AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"빌드가 끝났어요."}'
```

| 필드 | 설명 |
|---|---|
| `content` | 본문. 2000자 넘으면 나눠서 보내요. |
| `channel` | 보낼 채널. 생략하면 에이전트의 기본 채널. |
| `level` | `info`, `success`, `warning`, `error`. 넣으면 색이 있는 카드로 보내고 `content`는 카드 본문(4096자까지)이 돼요. |
| `title`, `url`, `fields` | 카드 제목, 제목 링크, `[{ "name", "value", "inline" }]` (25개까지). |
| `embeds` | 디스코드 embed를 직접 넣을 때 (10개까지, 글자 합 6000자까지). |
| `threadId` | 기존 스레드에 보낼 때 스레드 ID. |
| `threadName` | 포럼 채널에 새 글을 만들 때 제목. |
| `silent` | `true`면 알림 없이 보내요. |

성공하면 `200 {"ok":true,"agent":"claude","channel":"general","messageIds":["…"]}`.

| 상태 | 뜻 |
|---|---|
| 400 | 형식 오류 (`error`, `message`에 이유) |
| 401 | 토큰 없음 또는 틀림 |
| 403 | 이 에이전트에게 허용되지 않은 채널 |
| 413 | 본문 64KB 초과 또는 글이 너무 김 |
| 429 | 디스코드 속도 제한이나 대기열 가득 참. `Retry-After` 초만큼 기다렸다 다시 보내세요. |
| 502 | 디스코드가 거부함 (웹훅이 지워졌을 때 등) |
| 503 | 그 채널의 웹훅 시크릿이 없음 |

예시 클라이언트: [`examples/curl.sh`](examples/curl.sh), [`examples/python_client.py`](examples/python_client.py), [`examples/client.ts`](examples/client.ts).

### `GET /v1/me`

토큰이 맞는지와 보낼 수 있는 채널을 알려줘요.

### `POST /discord/<토큰>?channel=<채널>` (디스코드 웹훅 형식 그대로)

"디스코드 웹훅 URL"만 넣을 수 있는 도구(GitHub Actions, n8n, 모니터링 도구 등)를 위한 주소예요.
디스코드 웹훅 JSON(`content`, `embeds`, `thread_name`, `flags`)을 그대로 받고, `username`·`avatar_url`은 등록된 값으로 바꿔요.
`thread_id`도 쿼리로 받을 수 있어요. 토큰이 주소에 들어가니 주소를 공개된 곳에 두지 마세요.

## 에이전트 추가·토큰 교체

- 추가: `npm run token -- <새ID>` → `AGENTS`에 항목 추가 → 새 채널이면 `wrangler secret put WEBHOOK_<채널>` → `npm run deploy`.
- 토큰 교체: 새 토큰을 만들어 `tokenSha256`만 바꾸고 배포하면 옛 토큰은 바로 막혀요.

## 로컬 개발

```sh
cp .dev.vars.example .dev.vars   # 테스트용 웹훅 URL 넣기
npm run dev                      # http://localhost:8787
npm test
```

## 구조

| 파일 | 하는 일 |
|---|---|
| `src/index.ts` | Worker 진입점, `ChannelQueue` Durable Object |
| `src/app.ts` | 라우팅, 인증, 웹훅 시크릿 찾기, 응답 |
| `src/config.ts` | `AGENTS` 설정 검증 |
| `src/auth.ts` | 토큰 SHA-256 비교 |
| `src/message.ts` | 요청 검증, 글 나누기, 디스코드 페이로드 만들기 |
| `src/discord.ts` | 웹훅 전송, 속도 제한 대기·재시도 |
| `src/queue-core.ts` | 채널별 순차 전송 대기열 |
