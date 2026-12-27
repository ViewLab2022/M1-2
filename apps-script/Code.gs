/**
 * 구글 알리미 「K 뷰티」 메일의 기사 제목·매체명·링크를 Firestore `trends`에 저장합니다.
 * 처음 한 번 setup을 실행하면 과거 메일을 모두 저장하고, 매일 자동 실행을 예약합니다.
 */
const PROJECT_ID = 'k-beauty-intellegence-chat-bot';
const USER_ID = 'user_123';
const METRIC_NAME = 'k_beauty_google_alert'; // frontend/src/alerts.js의 METRIC_NAME과 같아야 합니다.
const TIME_ZONE = 'Asia/Seoul';
const ALERT_QUERY = 'from:googlealerts-noreply@google.com subject:"Google 알리미 - K 뷰티"';

function setup() {
  collect_('');
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === 'collectDaily')
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  // 알리미 메일은 오후 4시 무렵 도착하므로 오후 5시대에 실행합니다.
  ScriptApp.newTrigger('collectDaily').timeBased().inTimezone(TIME_ZONE).everyDays(1).atHour(17).create();
  console.log('매일 오후 5시대 자동 실행을 예약했습니다.');
}

// 최근 7일을 다시 읽어 같은 문서에 덮어쓰므로, 며칠 실행되지 않아도 채워지고 중복되지 않습니다.
function collectDaily() {
  collect_(' newer_than:7d');
}

function collect_(period) {
  const writes = [];
  const unreadable = [];
  let pageToken;
  do {
    const page = Gmail.Users.Messages.list('me', { q: ALERT_QUERY + period, maxResults: 100, pageToken });
    (page.messages || []).forEach(({ id }) => {
      const message = Gmail.Users.Messages.get('me', id, { format: 'full' });
      const received = new Date(Number(message.internalDate));
      const articles = parseAlertHtml(getHtml_(message.payload));
      if (articles.length) writes.push(toWrite_(received, articles));
      else unreadable.push(Utilities.formatDate(received, TIME_ZONE, 'yyyy-MM-dd'));
    });
    pageToken = page.nextPageToken;
  } while (pageToken);

  for (let i = 0; i < writes.length; i += 100) commit_(writes.slice(i, i + 100));
  console.log(`알리미 메일 ${writes.length}통을 저장했습니다.`);
  // 실패로 표시되어야 구글이 오류 메일을 보내므로, 저장을 마친 뒤 알립니다.
  if (unreadable.length) {
    throw new Error(`기사를 찾지 못한 메일이 있습니다. 메일 형식이 바뀌었는지 확인하세요: ${unreadable.join(', ')}`);
  }
  if (!writes.length) throw new Error('구글 알리미 메일을 찾지 못했습니다. 알리미가 켜져 있는지 확인하세요.');
}

function getHtml_(part) {
  if (part.mimeType === 'text/html' && part.body && part.body.data) {
    const data = part.body.data;
    const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  }
  return (part.parts || []).map(getHtml_).find(Boolean) || '';
}

function parseAlertHtml(html) {
  return html
    .split('itemtype="http://schema.org/Article"')
    .slice(1)
    .map((block) => {
      const link = block.match(/<a href="([^"]+)" itemprop="url"[^>]*>\s*<span itemprop="name">([\s\S]*?)<\/span>/);
      if (!link) return null;
      const publisher = block.match(/itemprop="publisher"[\s\S]*?<span itemprop="name">([\s\S]*?)<\/span>/);
      const name = publisher ? toText_(publisher[1]) : '';
      const target = toText_(link[1]).match(/[?&]url=([^&]+)/);
      const url = target ? decodeURIComponent(target[1]) : '';
      const title = removePublisher_(toText_(link[2]), name);
      return title && /^https?:\/\//.test(url) ? { title, publisher: name, url } : null;
    })
    .filter(Boolean);
}

function removePublisher_(title, publisher) {
  const suffix = ` - ${publisher}`;
  const short = publisher && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  return short.replace(/[\s|]+$/, '') || title;
}

function toText_(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…' };
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
      if (code[0] !== '#') return named[code.toLowerCase()] || whole;
      return String.fromCodePoint(/^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function toWrite_(received, articles) {
  const day = Utilities.formatDate(received, TIME_ZONE, 'yyyy-MM-dd');
  const text = (value) => ({ stringValue: value });
  return {
    update: {
      name: `projects/${PROJECT_ID}/databases/(default)/documents/trends/${METRIC_NAME}_${USER_ID}_${day}`,
      fields: {
        user_id: text(USER_ID),
        metric_name: text(METRIC_NAME),
        timestamp: { timestampValue: received.toISOString() },
        value: { integerValue: String(articles.length) },
        content: text(articles.map((article) => article.title).join('\n')),
        source: text('Google 알리미'),
        articles: {
          arrayValue: {
            values: articles.map(({ title, publisher, url }) => ({
              mapValue: { fields: { title: text(title), publisher: text(publisher), url: text(url) } },
            })),
          },
        },
      },
    },
  };
}

function commit_(writes) {
  const response = UrlFetchApp.fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`,
    {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: `Bearer ${ScriptApp.getOAuthToken()}`,
        'x-goog-user-project': PROJECT_ID,
      },
      payload: JSON.stringify({ writes }),
      muteHttpExceptions: true,
    },
  );
  if (response.getResponseCode() !== 200) {
    throw new Error(`Firestore 저장 실패(HTTP ${response.getResponseCode()}): ${response.getContentText().slice(0, 500)}`);
  }
}
