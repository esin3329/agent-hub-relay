"""표준 라이브러리만 쓰는 중계 서버 클라이언트 예시.

사용법:
    export RELAY_URL=https://agent-hub-relay.<계정>.workers.dev
    export AGENT_TOKEN=ahr_...
    python examples/python_client.py "보낼 내용"
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request


def post(content: str, channel: str | None = None, level: str | None = None, title: str | None = None) -> dict:
    body = {"content": content}
    if channel:
        body["channel"] = channel
    if level:
        body["level"] = level
    if title:
        body["title"] = title
    req = urllib.request.Request(
        os.environ["RELAY_URL"].rstrip("/") + "/v1/messages",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {os.environ['AGENT_TOKEN']}", "Content-Type": "application/json"},
        method="POST",
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.load(res)
        except urllib.error.HTTPError as err:
            if err.code == 429 and attempt < 2:
                time.sleep(int(err.headers.get("Retry-After", "5")))
                continue
            raise RuntimeError(f"{err.code}: {err.read().decode()}") from err
    raise RuntimeError("unreachable")


if __name__ == "__main__":
    print(post(" ".join(sys.argv[1:]) or "안녕하세요, 파이썬 에이전트예요."))
