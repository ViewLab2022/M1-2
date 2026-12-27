import { useEffect, useMemo, useState } from 'react'
import { topicShares, topicsOf, toArticles } from './alerts'
import './App.css'

const API_BASE_URL = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL)
const DEFAULT_USER_ID = 'user_123'
const RETRY_DELAYS_MS = [5000, 10000, 15000, 20000, 20000, 20000]
const SETTINGS_KEY = 'kbeauty-dashboard-settings'

function normalizeBaseUrl(value) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
}

function getSavedSettings() {
  const saved = window.localStorage.getItem(SETTINGS_KEY)

  if (!saved) {
    return { baseUrl: API_BASE_URL, userId: DEFAULT_USER_ID }
  }

  try {
    const parsed = JSON.parse(saved)
    return {
      baseUrl: normalizeBaseUrl(parsed.baseUrl) || API_BASE_URL,
      userId: typeof parsed.userId === 'string' ? parsed.userId : DEFAULT_USER_ID,
    }
  } catch {
    return { baseUrl: API_BASE_URL, userId: DEFAULT_USER_ID }
  }
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

// Render 무료 서버는 접속이 없으면 꺼지고, 켜지는 동안에는 연결이 실패하거나 429·502·504를 반환합니다.
async function requestJsonWhenAwake(url, options) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await requestJson(url, options)
    } catch (error) {
      const isWaking =
        error instanceof TypeError || [429, 502, 504].includes(error?.status)
      if (
        options.signal.aborted ||
        !isWaking ||
        attempt >= RETRY_DELAYS_MS.length
      ) {
        throw error
      }
      await wait(RETRY_DELAYS_MS[attempt], options.signal)
    }
  }
}

async function requestJson(url, options) {
  const response = await fetch(url, options)
  const body = await response.text()
  let data

  try {
    data = body ? JSON.parse(body) : null
  } catch {
    data = body
  }

  if (!response.ok) {
    const detail =
      typeof data === 'object' && data !== null
        ? data.detail || data.message
        : data
    const error = new Error(
      typeof detail === 'string' && detail
        ? `${detail} (HTTP ${response.status})`
        : `요청에 실패했습니다. (HTTP ${response.status})`,
    )
    error.status = response.status
    throw error
  }

  return data
}

function formatNumber(value) {
  return new Intl.NumberFormat('ko-KR', {
    maximumFractionDigits: 1,
  }).format(value)
}

function formatDate(value) {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return '날짜 미상'
  }

  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date)
}

function TopicShares({ shares }) {
  return (
    <ul className="topic-list">
      {shares.topics.map((topic) => (
        <li key={topic.name}>
          <div className="topic-heading">
            <span>{topic.name}</span>
            <strong>{Math.round(topic.recent)}%</strong>
          </div>
          <div className="topic-track" aria-hidden="true">
            <span style={{ width: `${topic.recent}%` }} />
          </div>
          <span className="topic-previous">
            {topic.previous === null
              ? '직전 4주 자료 없음'
              : `직전 4주 ${Math.round(topic.previous)}%`}
          </span>
        </li>
      ))}
    </ul>
  )
}

function App() {
  const [settings, setSettings] = useState(getSavedSettings)
  const [baseUrlInput, setBaseUrlInput] = useState(settings.baseUrl)
  const [userIdInput, setUserIdInput] = useState(settings.userId)
  const [connection, setConnection] = useState(() =>
    settings.baseUrl ? settings : null,
  )
  const [connectionError, setConnectionError] = useState('')
  const [points, setPoints] = useState([])
  const [dashboardState, setDashboardState] = useState(() =>
    settings.baseUrl ? 'loading' : 'idle',
  )
  const [dashboardError, setDashboardError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [chatInput, setChatInput] = useState('')
  const [chatMessages, setChatMessages] = useState([])
  const [isSending, setIsSending] = useState(false)
  const [chatError, setChatError] = useState('')

  useEffect(() => {
    if (!connection) {
      return
    }

    const controller = new AbortController()
    const encodedUserId = encodeURIComponent(connection.userId)
    const root = connection.baseUrl

    requestJsonWhenAwake(
      `${root}/api/v1/timeseries/trends/chart/${encodedUserId}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (controller.signal.aborted) {
          return
        }

        if (!Array.isArray(result)) {
          throw new Error('차트 API가 배열 형식의 데이터를 반환하지 않았습니다.')
        }

        setPoints(result)
        setDashboardState('success')
      })
      .catch((error) => {
        if (controller.signal.aborted) {
          return
        }

        setPoints([])
        setDashboardError(
          error instanceof Error ? error.message : '백엔드 요청에 실패했습니다.',
        )
        setDashboardState('error')
      })

    return () => controller.abort()
  }, [connection, refreshVersion])

  const articles = useMemo(() => toArticles(points), [points])
  const shares = useMemo(() => topicShares(articles), [articles])

  function connectBackend(event) {
    event.preventDefault()
    setConnectionError('')

    const baseUrl = normalizeBaseUrl(baseUrlInput)
    const userId = userIdInput.trim()

    if (!baseUrl || !userId) {
      setConnectionError('백엔드 주소와 사용자 ID를 모두 입력해 주세요.')
      return
    }

    try {
      const parsedUrl = new URL(baseUrl)
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('백엔드 주소는 http 또는 https URL이어야 합니다.')
      }
    } catch (error) {
      setConnectionError(
        error instanceof Error && error.message.startsWith('백엔드 주소')
          ? error.message
          : '올바른 백엔드 주소를 입력해 주세요. 예: https://api.example.com',
      )
      return
    }

    const nextSettings = { baseUrl, userId }

    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(nextSettings))
    } catch {
      setConnectionError('브라우저에 연결 설정을 저장하지 못했습니다.')
      return
    }

    setSettings(nextSettings)
    setBaseUrlInput(baseUrl)
    setUserIdInput(userId)
    setPoints([])
    setDashboardState('loading')
    setDashboardError('')
    setConnection(nextSettings)
    setChatMessages([])
    setChatError('')
  }

  async function sendMessage(event) {
    event.preventDefault()
    const message = chatInput.trim()

    if (!connection || !message || isSending) {
      return
    }

    setChatInput('')
    setChatError('')
    setChatMessages((messages) => [...messages, { role: 'user', text: message }])
    setIsSending(true)

    try {
      const result = await requestJson(`${connection.baseUrl}/api/v1/chat/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      })

      if (typeof result?.response !== 'string') {
        throw new Error('채팅 API 응답 형식이 올바르지 않습니다.')
      }

      setChatMessages((messages) => [
        ...messages,
        { role: 'assistant', text: result.response },
      ])
    } catch (error) {
      setChatError(
        error instanceof Error ? error.message : '메시지를 전송하지 못했습니다.',
      )
    } finally {
      setIsSending(false)
    }
  }

  const isConnected = Boolean(connection)

  return (
    <main className="dashboard-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="K-Beauty 인사이트 홈">
          <span className="brand-mark" aria-hidden="true">b.</span>
          <span>beau<span className="brand-accent">trend</span></span>
        </a>
        <div className="topbar-right">
          <span className={`connection-pill ${isConnected ? 'is-ready' : ''}`}>
            <span className="status-dot" />
            {isConnected ? '백엔드 연결 설정됨' : '연결 설정 필요'}
          </span>
          <a className="topbar-link" href="#settings">연결 설정</a>
        </div>
      </header>

      <section className="hero-section">
        <div className="hero-copy">
          <span className="eyebrow"><span /> BEAUTY, BACKED BY DATA</span>
          <h1>트렌드를 읽고,<br /><span>다음 기회를 발견하세요.</span></h1>
          <p>실시간 K-뷰티 인사이트를 한곳에서 확인하고 AI와 함께 다음 전략을 찾아보세요.</p>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="orbit-center">뷰티<br />인사이트</div>
          <span className="orbit-sparkle sparkle-one">✳</span>
          <span className="orbit-sparkle sparkle-two">✦</span>
          <span className="orbit-sparkle sparkle-three">✧</span>
        </div>
      </section>

      <section className="settings-card" id="settings">
        <div className="settings-heading">
          <div>
            <span className="section-kicker">GET CONNECTED</span>
            <h2>내 백엔드 연결하기</h2>
          </div>
          <span className="settings-index">01 / CONNECT</span>
        </div>
        <form className="settings-form" onSubmit={connectBackend}>
          <label>
            <span>백엔드 주소</span>
            <input
              type="url"
              placeholder="https://your-api.example.com"
              value={baseUrlInput}
              onChange={(event) => setBaseUrlInput(event.target.value)}
              required
            />
          </label>
          <label>
            <span>사용자 ID</span>
            <input
              type="text"
              placeholder="user_123"
              value={userIdInput}
              onChange={(event) => setUserIdInput(event.target.value)}
              required
            />
          </label>
          <button className="button button-dark connect-button" type="submit">
            데이터 불러오기 <span aria-hidden="true">↗</span>
          </button>
        </form>
        <p className="settings-hint">
          주소는 FastAPI 서버의 기본 주소를 입력하세요. 사용자 ID는 백엔드에 저장된 데이터와 일치해야 합니다.
        </p>
        {connectionError && <p className="inline-error" role="alert">{connectionError}</p>}
      </section>

      <section className="overview-section" aria-labelledby="overview-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">YOUR BEAUTY BRIEFING</span>
            <h2 id="overview-title">오늘의 트렌드 브리핑</h2>
          </div>
          <div className="section-actions">
            {isConnected && (
              <button
                className="button button-outline"
                type="button"
                onClick={() => {
                  setDashboardState('loading')
                  setDashboardError('')
                  setRefreshVersion((version) => version + 1)
                }}
                disabled={dashboardState === 'loading'}
              >
                {dashboardState === 'loading' ? '불러오는 중…' : '새로고침 ↻'}
              </button>
            )}
          </div>
        </div>

        {!isConnected && (
          <div className="notice-card">
            <span className="notice-icon" aria-hidden="true">↗</span>
            <div>
              <strong>백엔드 주소를 연결하면 실제 데이터가 표시됩니다.</strong>
              <p>위 입력란에 배포된 FastAPI 서버 주소와 사용자 ID를 입력해 주세요.</p>
            </div>
          </div>
        )}

        {dashboardState === 'loading' && (
          <div className="notice-card loading-card" role="status">
            <span className="loading-spinner" />
            <div>
              <strong>백엔드 데이터를 불러오고 있어요.</strong>
              <p>서버가 절전 상태였다면 켜지는 데 1~2분 걸릴 수 있습니다.</p>
            </div>
          </div>
        )}

        {dashboardState === 'error' && (
          <div className="notice-card error-card" role="alert">
            <span className="notice-icon" aria-hidden="true">!</span>
            <div>
              <strong>데이터를 불러오지 못했습니다.</strong>
              <p>{dashboardError}</p>
              <p className="error-hint">
                {dashboardError.includes('(HTTP 503)')
                  ? '백엔드의 데이터베이스 설정을 확인해 주세요. Render의 FIRESTORE_CREDENTIALS_JSON 환경 변수에 유효한 서비스 계정 JSON이 필요합니다.'
                  : dashboardError.includes('(HTTP 404)')
                    ? '이 사용자 ID로 저장된 데이터가 없습니다. 사용자 ID와 구글 알리미 수집(Apps Script) 실행 결과를 확인해 주세요.'
                    : '백엔드가 실행 중인지, 사용자 ID가 맞는지, 서버 CORS에서 이 Vercel 도메인을 허용하는지 확인해 주세요.'}
              </p>
            </div>
          </div>
        )}

        {dashboardState === 'success' && !articles.length && (
          <div className="notice-card">
            <span className="notice-icon" aria-hidden="true">!</span>
            <div>
              <strong>아직 저장된 구글 알리미 기사가 없습니다.</strong>
              <p>Google Apps Script에서 setup 함수를 한 번 실행한 뒤 새로고침해 주세요.</p>
            </div>
          </div>
        )}

        {dashboardState === 'success' && articles.length > 0 && (
          <>
            <div className="stats-grid stats-grid-three">
              <article className="stat-card stat-primary">
                <div className="stat-topline">
                  <span>최근 7일 최다 주제</span>
                  <span className="stat-icon">✳</span>
                </div>
                <strong className="stat-text">{shares.topics[0].name}</strong>
                <span className="stat-caption">
                  기사 {shares.recentCount}건 중 {Math.round(shares.topics[0].recent)}%
                </span>
                <span className="stat-decoration" aria-hidden="true">✳</span>
              </article>
              <article className="stat-card">
                <div className="stat-topline">
                  <span>마지막 수신일</span>
                  <span className="stat-icon icon-lilac">↗</span>
                </div>
                <strong className="stat-text">{formatDate(articles[0].time)}</strong>
                <span className="stat-caption">구글 알리미 「K 뷰티」</span>
              </article>
              <article className="stat-card">
                <div className="stat-topline">
                  <span>모은 기사</span>
                  <span className="stat-icon icon-green">◎</span>
                </div>
                <strong>{formatNumber(articles.length)}</strong>
                <span className="stat-caption">
                  {formatDate(articles[articles.length - 1].time)}부터, 중복 링크 제외
                </span>
              </article>
            </div>

            <div className="content-grid">
              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="section-kicker">LATEST ARTICLES</span>
                    <h3>최근 기사</h3>
                  </div>
                  <span className="panel-badge">최신 10건</span>
                </div>
                <ul className="article-list">
                  {articles.slice(0, 10).map((article) => (
                    <li key={article.url}>
                      <a href={article.url} target="_blank" rel="noopener noreferrer">
                        {article.title}
                      </a>
                      <span>
                        {[article.publisher, formatDate(article.time), ...topicsOf(article.title)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </article>

              <article className="panel">
                <div className="panel-heading">
                  <div>
                    <span className="section-kicker">TOPIC SHARE</span>
                    <h3>최근 7일 주제별 비중</h3>
                  </div>
                </div>
                <TopicShares shares={shares} />
                <p className="range-footnote">
                  구글 알리미가 고른 콘텐츠(하루 약 10건, 블로그·영상 포함)의 제목을 낱말로 분류한
                  값입니다. 전체 언론 보도의 비중이 아니며, 한 기사가 여러 주제에 포함될 수 있습니다.
                </p>
              </article>
            </div>
          </>
        )}
      </section>

      <section className="assistant-section" aria-labelledby="assistant-title">
        <div className="assistant-intro">
          <span className="section-kicker">YOUR AI BEAUTY PARTNER</span>
          <h2 id="assistant-title">인사이트를<br /><span>대화로 넓혀보세요.</span></h2>
          <p>뷰티 트렌드에 대해 궁금한 점을 물어보세요. K-뷰티 전문가 AI가 한국어로 답변합니다.</p>
          <span className="assistant-flower" aria-hidden="true">✳</span>
        </div>
        <div className="chat-panel">
          <div className="chat-heading">
            <div className="chat-avatar">b.</div>
            <div>
              <strong>뷰티 인사이트 AI</strong>
              <span><i /> K-뷰티 전문가</span>
            </div>
            <span className="chat-sparkle" aria-hidden="true">✦</span>
          </div>
          <div className="chat-messages" aria-live="polite">
            {!chatMessages.length && (
              <div className="chat-welcome">
                <span aria-hidden="true">✳</span>
                <p>안녕하세요! K-뷰티 트렌드나 뷰티 전략에 대해 무엇이든 물어보세요.</p>
              </div>
            )}
            {chatMessages.map((message, index) => (
              <div
                className={`chat-message ${message.role === 'user' ? 'from-user' : 'from-assistant'}`}
                key={`${message.role}-${index}`}
              >
                {message.text}
              </div>
            ))}
            {isSending && <div className="chat-message from-assistant">답변을 준비하고 있어요…</div>}
            {chatError && <p className="chat-error" role="alert">{chatError}</p>}
          </div>
          <form className="chat-form" onSubmit={sendMessage}>
            <input
              type="text"
              aria-label="AI에게 보낼 메시지"
              placeholder={isConnected ? '궁금한 트렌드를 물어보세요…' : '먼저 백엔드 주소를 연결해 주세요'}
              value={chatInput}
              onChange={(event) => setChatInput(event.target.value)}
              disabled={!isConnected || isSending}
            />
            <button
              type="submit"
              aria-label="메시지 보내기"
              disabled={!isConnected || isSending || !chatInput.trim()}
            >
              ↗
            </button>
          </form>
        </div>
      </section>

      <footer className="footer">
        <a className="brand footer-brand" href="/" aria-label="K-Beauty 인사이트 홈">
          <span className="brand-mark" aria-hidden="true">b.</span>
          <span>beau<span className="brand-accent">trend</span></span>
        </a>
        <span>작은 신호에서, 다음 뷰티 트렌드까지.</span>
        <span>© 2026 BEAUTREND</span>
      </footer>
      <span className="connection-description" aria-live="polite">
        {isConnected ? `연결된 사용자: ${settings.userId}` : ''}
      </span>
    </main>
  )
}

export default App
