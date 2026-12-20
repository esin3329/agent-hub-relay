#!/usr/bin/env sh
# 사용법: RELAY_URL=https://agent-hub-relay.<계정>.workers.dev AGENT_TOKEN=ahr_... ./examples/curl.sh
set -eu

# 1) 일반 메시지 (기본 채널)
curl -sS -X POST "$RELAY_URL/v1/messages" \
  -H "Authorization: Bearer $AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"빌드가 끝났어요."}'
echo

# 2) 색이 있는 카드 (alerts 채널)
curl -sS -X POST "$RELAY_URL/v1/messages" \
  -H "Authorization: Bearer $AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"channel":"alerts","level":"warning","title":"디스크 사용량 경고","content":"mini-pc / 92% 사용 중","fields":[{"name":"호스트","value":"mini-pc","inline":true}]}'
echo
