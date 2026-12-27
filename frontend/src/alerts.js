export const METRIC_NAME = 'k_beauty_google_alert' // apps-script/Code.gs의 METRIC_NAME과 같아야 합니다.

const DAY_MS = 24 * 60 * 60 * 1000

// 제목에 아래 낱말이 있으면 해당 주제로 셉니다. 한 기사가 여러 주제에 속할 수 있습니다.
const TOPICS = [
  {
    name: '수출·해외 시장',
    pattern: /수출|해외|글로벌|(?<!신)세계|미국|美|뉴욕|유럽|북미|중국|中|일본|日|인도네시아|인니|베트남|프랑스|브라질|중동/,
  },
  {
    name: '유통·관광',
    pattern: /올리브영|올영|무신사|다이소|쿠팡|아마존|G마켓|면세|백화점|편의점|호텔|관광|외국인|매장|입점|쇼핑/,
  },
  {
    name: '기업·투자',
    pattern: /M&A|인수|투자|사모펀드|상장|IPO|실적|매출|주가|수혜주|몸값|ODM|코스맥스|콜마|에이피알|달바|구다이|아모레/i,
  },
  {
    name: '약국·더마·의료미용',
    pattern: /약국|약사|더마|피부과|의료|시술|치료|재생|PDRN/i,
  },
  {
    name: '위조·규제·인증',
    pattern: /짝퉁|가품|위조|규제|할랄|인증|식약처|특허|안전성|지재처/,
  },
]

function isWebUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

// 최신순으로 정렬하고, 여러 날 반복해서 온 같은 링크는 가장 최근 것만 남깁니다.
export function toArticles(points) {
  const seen = new Set()
  return points
    .filter((point) => point.metric_name === METRIC_NAME && Array.isArray(point.articles))
    .map((point) => ({ ...point, time: new Date(point.timestamp).getTime() }))
    .filter((point) => !Number.isNaN(point.time))
    .sort((left, right) => right.time - left.time)
    .flatMap((point) => point.articles.map((article) => ({ ...article, time: point.time })))
    .filter((article) => {
      if (!article.title || !isWebUrl(article.url) || seen.has(article.url)) {
        return false
      }
      seen.add(article.url)
      return true
    })
}

export function topicsOf(title) {
  return TOPICS.filter(({ pattern }) => pattern.test(title)).map(({ name }) => name)
}

// 마지막 수신일을 기준으로 최근 7일과 그 직전 28일의 주제별 비중(%)을 구합니다.
export function topicShares(articles) {
  const latest = articles[0]?.time ?? 0
  const age = (article) => Math.round((latest - article.time) / DAY_MS)
  const recent = articles.filter((article) => age(article) < 7)
  const previous = articles.filter((article) => age(article) >= 7 && age(article) < 35)
  const share = (group, pattern) =>
    group.length
      ? (group.filter(({ title }) => pattern.test(title)).length / group.length) * 100
      : null

  return {
    recentCount: recent.length,
    previousCount: previous.length,
    topics: TOPICS.map(({ name, pattern }) => ({
      name,
      recent: share(recent, pattern),
      previous: share(previous, pattern),
    })).sort((left, right) => right.recent - left.recent),
  }
}
