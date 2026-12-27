"""GDELT에서 K-뷰티 관련 뉴스의 일별 기사 수를 받아 Firestore `trends`에 저장합니다.

사용법:
    python collect_news_count.py --dry-run   # 조회만 하고 저장하지 않음
    python collect_news_count.py             # FIRESTORE_CREDENTIALS_JSON 필요

날짜는 UTC 기준입니다. 매번 최근 3개월을 다시 받아 같은 문서에 덮어쓰므로
여러 번 실행해도 중복되지 않고, 실행이 빠진 날도 다음 실행에서 채워집니다.
"""

import argparse
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API_URL = "https://api.gdeltproject.org/api/v2/doc/doc"
QUERY = '("K-beauty" OR "Korean beauty" OR "Korean skincare" OR "Korean cosmetics")'
METRIC_NAME = "k_beauty_news_count"  # frontend/src/App.jsx의 METRIC_NAME과 같아야 합니다.
USER_ID = os.environ.get("TREND_USER_ID") or "user_123"
PROJECT_ID = os.environ.get("FIRESTORE_PROJECT_ID") or "k-beauty-intellegence-chat-bot"


def fetch_timeline(attempts=5, wait=20):
    params = {"query": QUERY, "mode": "timelinevolraw", "format": "json", "timespan": "3m"}
    request = urllib.request.Request(
        f"{API_URL}?{urllib.parse.urlencode(params)}",
        headers={"User-Agent": "M1-2-news-count/1.0 (+https://github.com/ViewLab2022/M1-2)"},
    )
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read().decode("utf-8-sig")
            try:
                return json.loads(body)
            except json.JSONDecodeError:
                # GDELT는 검색식 오류도 HTTP 200과 일반 텍스트로 알려 줍니다.
                raise RuntimeError(f"GDELT가 JSON이 아닌 응답을 보냈습니다: {body[:200]!r}") from None
        except urllib.error.HTTPError as error:
            if error.code != 429 and error.code < 500:
                raise
            reason = f"HTTP {error.code}"
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            reason = str(error)
        if attempt < attempts:
            print(f"GDELT 요청 실패({reason}), {wait * attempt}초 후 재시도합니다.")
            time.sleep(wait * attempt)
    raise RuntimeError(f"GDELT 요청이 {attempts}회 실패했습니다: {reason}")


def parse_daily_counts(payload, today):
    timeline = payload.get("timeline") or []
    points = timeline[0].get("data", []) if timeline else []
    rows = {}
    for point in points:
        day = datetime.strptime(point["date"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        midnight = day.replace(hour=0, minute=0, second=0)
        if midnight in rows:
            raise RuntimeError(f"일별 자료가 아닙니다. 같은 날짜가 반복됩니다: {midnight:%Y-%m-%d}")
        rows[midnight] = (int(point["value"]), int(point["norm"]) if "norm" in point else None)
    days = sorted(rows)
    # 조회 구간의 첫날은 일부 시간만 포함될 수 있고, 오늘은 아직 끝나지 않았으므로 제외합니다.
    complete = [day for day in days[1:] if day.date() < today]
    if not complete:
        raise RuntimeError("GDELT 응답에 집계가 끝난 날짜가 없습니다.")
    return [(day, *rows[day]) for day in complete]


def save(rows):
    from google.cloud import firestore
    from google.oauth2 import service_account

    raw = os.environ.get("FIRESTORE_CREDENTIALS_JSON")
    if not raw:
        raise SystemExit("FIRESTORE_CREDENTIALS_JSON이 없습니다. GitHub 저장소의 Actions secrets에 추가하세요.")
    credentials = service_account.Credentials.from_service_account_info(json.loads(raw))
    db = firestore.Client(project=PROJECT_ID, credentials=credentials)
    batch = db.batch()  # 3개월 약 90건으로, 배치 한도(500건)보다 적습니다.
    for day, count, total in rows:
        document = db.collection("trends").document(f"{METRIC_NAME}_{USER_ID}_{day:%Y-%m-%d}")
        batch.set(document, {
            "user_id": USER_ID,
            "metric_name": METRIC_NAME,
            "timestamp": day,
            "value": count,
            "total_articles": total,
            "content": f"K-뷰티 관련 기사 {count}건",
            "source": "GDELT Project",
            "query": QUERY,
        })
    batch.commit()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="저장하지 않고 조회 결과만 출력")
    args = parser.parse_args()

    rows = parse_daily_counts(fetch_timeline(), datetime.now(timezone.utc).date())
    for day, count, total in rows[-7:]:
        print(f"{day:%Y-%m-%d}: {count}건 (GDELT 전체 {total}건)")
    if not args.dry_run:
        save(rows)
    counts = [count for _, count, _ in rows]
    # ::notice::는 GitHub Actions 실행 화면에 요약으로 표시됩니다.
    print(
        f"::notice::{'조회만 함' if args.dry_run else '저장 완료'}: {len(rows)}일 "
        f"({rows[0][0]:%Y-%m-%d} ~ {rows[-1][0]:%Y-%m-%d}), "
        f"일별 최소 {min(counts)} / 평균 {sum(counts) / len(counts):.1f} / 최대 {max(counts)}건, "
        f"0건인 날 {counts.count(0)}일"
    )


if __name__ == "__main__":
    main()
