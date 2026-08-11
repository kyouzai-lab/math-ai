// ============================================================================
// 振り返り画面のロジック
// ----------------------------------------------------------------------------
// 自分の過去ログ(students/{uid}/logs)を日付順(新しい順)で一覧表示。
// 各カードは summary を見せ、タップで全文(messages)を開く。
// needsFollowUp が立っているログには「先生と かくにん」バッジ(amber系)を出す。
// ============================================================================

import {
  auth, db,
  onAuthStateChanged, signOut,
  collection, getDocs, query, orderBy,
} from './firebase-config.js';

const logList = document.getElementById('logList');
const emptyMsg = document.getElementById('emptyMsg');
const loadMsg = document.getElementById('loadMsg');

document.getElementById('logoutBtn').addEventListener('click', async () => {
  try { await signOut(auth); } catch (_) { /* noop */ }
  window.location.replace('index.html');
});

onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace('index.html'); return; }
  await loadLogs(user.uid);
});

function fmtDate(ts) {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  const d = ts.toDate();
  const w = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日(${w}) ${hh}:${mm}`;
}

async function loadLogs(uid) {
  try {
    const q = query(collection(db, 'students', uid, 'logs'), orderBy('startedAt', 'desc'));
    const snap = await getDocs(q);
    loadMsg.style.display = 'none';

    if (snap.empty) { emptyMsg.style.display = 'block'; return; }

    snap.forEach((docSnap) => {
      logList.appendChild(renderCard(docSnap.data()));
    });
  } catch (_) {
    loadMsg.style.display = 'none';
    emptyMsg.textContent = 'うまく よみこめなかったよ。もういちど ひらいてね。';
    emptyMsg.style.display = 'block';
  }
}

function renderCard(log) {
  const card = document.createElement('div');
  card.className = 'card log-card';

  const head = document.createElement('div');
  head.className = 'log-head';

  const date = document.createElement('span');
  date.className = 'date';
  date.textContent = fmtDate(log.startedAt);
  head.appendChild(date);

  if (log.unit) {
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.textContent = log.unit;
    head.appendChild(unit);
  }
  if (log.hasImage) {
    const pic = document.createElement('span');
    pic.className = 'unit';
    pic.textContent = '📷';
    head.appendChild(pic);
  }
  if (log.needsFollowUp) {
    const badge = document.createElement('span');
    badge.className = 'badge-follow';
    badge.textContent = '先生と かくにん';
    head.appendChild(badge);
  }
  card.appendChild(head);

  const summary = document.createElement('div');
  summary.className = 'summary';
  summary.textContent = log.summary ? `📝 ${log.summary}` : '（まとめは まだ ないよ）';
  card.appendChild(summary);

  // 全文(タップで開閉)
  const detail = document.createElement('div');
  detail.className = 'log-detail';
  const msgs = Array.isArray(log.messages) ? log.messages : [];
  for (const m of msgs) {
    const b = document.createElement('div');
    b.className = `bubble ${m.role === 'user' ? 'me' : 'ai'}`;
    const who = document.createElement('div');
    who.className = 'who';
    who.textContent = m.role === 'user' ? 'きみ' : 'AIせんせい';
    b.appendChild(who);
    if (m.text) {
      const body = document.createElement('div');
      body.textContent = m.text;
      b.appendChild(body);
    }
    if (m.hasImage) {
      // 画像本体は保存していないため、送った印だけ表示
      const tag = document.createElement('div');
      tag.className = 'photo-tag';
      tag.textContent = '📷 しゃしんを おくったよ';
      b.appendChild(tag);
    }
    detail.appendChild(b);
  }
  card.appendChild(detail);

  card.addEventListener('click', () => detail.classList.toggle('show'));
  return card;
}
