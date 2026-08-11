// ============================================================================
// 教師ダッシュボード
// ----------------------------------------------------------------------------
// - 認可: ログイン後 teachers/{uid} の存在を確認。無ければ表示させない。
// - クラス全児童のログをコレクショングループで新しい順に取得(件数上限つき)。
//   一覧は「メタ情報 + summary」だけを描画し、対話全文は行クリックで展開する
//   (全文は取得済みデータから描画するだけ = 追加の Firestore 読み取りは発生しない)。
// - 絞り込み(児童/単元/日付/要フォロー)と並び替えはクライアント側で行う。
//
// ※ 一覧を最初から全文表示しない設計(読み込み量・無料枠の節約)。
// ※ teachers 認可を経ずに全児童データを取得しない(下の getDoc チェックを必ず通す)。
// ============================================================================

import {
  auth, db,
  onAuthStateChanged, signOut,
  collection, collectionGroup, getDocs, getDoc, doc,
  query, orderBy, limit,
} from './firebase-config.js';

const MAX_LOGS = 300; // 取得件数の上限(読み取り数を抑える)

let allRows = [];
const studentMap = new Map();

// ---- DOM ----
const el = (id) => document.getElementById(id);
const loadingEl = el('loading');
const deniedEl = el('denied');
const mainEl = el('main');
const listEl = el('list');
const emptyEl = el('empty');
const loadErrorEl = el('loadError');

el('logoutBtn').addEventListener('click', async () => {
  try { await signOut(auth); } catch (_) { /* noop */ }
  window.location.replace('index.html');
});

// ---- 認証 & 認可 ----
onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace('index.html'); return; }

  let isTeacher = false;
  try {
    const snap = await getDoc(doc(db, 'teachers', user.uid));
    isTeacher = snap.exists();
  } catch (_) {
    isTeacher = false;
  }

  if (!isTeacher) {
    loadingEl.style.display = 'none';
    deniedEl.style.display = 'block';
    try { await signOut(auth); } catch (_) { /* noop */ }
    return;
  }

  el('teacherEmail').textContent = user.email || '';
  await loadData();
});

// ---- データ取得 ----
async function loadData() {
  // 児童プロフィール(表示名・出席番号)
  try {
    const ss = await getDocs(collection(db, 'students'));
    ss.forEach((d) => studentMap.set(d.id, d.data()));
  } catch (_) { /* プロフィールが取れなくてもログ側は表示する */ }

  // 全児童ログ(コレクショングループ・新しい順・上限つき)
  try {
    const qs = await getDocs(
      query(collectionGroup(db, 'logs'), orderBy('startedAt', 'desc'), limit(MAX_LOGS)),
    );
    allRows = qs.docs.map((d) => {
      const data = d.data();
      const sid = d.ref.parent.parent ? d.ref.parent.parent.id : '';
      const prof = studentMap.get(sid) || {};
      const startedAt = data.startedAt && typeof data.startedAt.toDate === 'function'
        ? data.startedAt.toDate() : null;
      return {
        studentId: sid,
        name: prof.displayName || sid || '(不明)',
        unit: data.unit || '',
        startedAt,
        hintCount: typeof data.hintCount === 'number' ? data.hintCount : 0,
        needsFollowUp: !!data.needsFollowUp,
        hasImage: !!data.hasImage,
        summary: typeof data.summary === 'string' ? data.summary : '',
        messages: Array.isArray(data.messages) ? data.messages : [],
      };
    });

    loadingEl.style.display = 'none';
    mainEl.style.display = 'block';
    buildFilters();
    bindFilters();
    render();
  } catch (e) {
    loadingEl.style.display = 'none';
    // 教師向け画面なので概要は出してよい(児童の個人情報は含めない)。
    loadErrorEl.style.display = 'block';
    loadErrorEl.textContent =
      'ログを読み込めませんでした。Firestore のルール/インデックスがデプロイ済みか確認してください。';
    console.error('dashboard_load_failed', e && e.code ? e.code : 'unknown');
  }
}

// ---- フィルタUIの構築 ----
function buildFilters() {
  const students = [...new Set(allRows.map((r) => r.name))].sort((a, b) => a.localeCompare(b, 'ja'));
  const units = [...new Set(allRows.map((r) => r.unit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));

  const sSel = el('fStudent');
  for (const name of students) {
    const o = document.createElement('option');
    o.value = name; o.textContent = name; sSel.appendChild(o);
  }
  const uSel = el('fUnit');
  for (const u of units) {
    const o = document.createElement('option');
    o.value = u; o.textContent = u; uSel.appendChild(o);
  }
  el('kpiStudents').textContent = String(studentMap.size || students.length);
}

function bindFilters() {
  ['fStudent', 'fUnit', 'fDate', 'fSort', 'fFollow'].forEach((id) => {
    el(id).addEventListener('change', render);
  });
  el('fReset').addEventListener('click', () => {
    el('fStudent').value = '';
    el('fUnit').value = '';
    el('fDate').value = '';
    el('fSort').value = 'new';
    el('fFollow').checked = false;
    render();
  });
}

// ---- 絞り込み & 並び替え & 描画 ----
function sameDay(d, ymd) {
  if (!d || !ymd) return false;
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return local === ymd;
}

function render() {
  const fStudent = el('fStudent').value;
  const fUnit = el('fUnit').value;
  const fDate = el('fDate').value;
  const fFollow = el('fFollow').checked;
  const fSort = el('fSort').value;

  let rows = allRows.filter((r) => {
    if (fStudent && r.name !== fStudent) return false;
    if (fUnit && r.unit !== fUnit) return false;
    if (fFollow && !r.needsFollowUp) return false;
    if (fDate && !sameDay(r.startedAt, fDate)) return false;
    return true;
  });

  rows.sort((a, b) => {
    if (fSort === 'hint') return b.hintCount - a.hintCount;
    const ta = a.startedAt ? a.startedAt.getTime() : 0;
    const tb = b.startedAt ? b.startedAt.getTime() : 0;
    return fSort === 'old' ? ta - tb : tb - ta;
  });

  el('kpiShown').textContent = String(rows.length);
  el('kpiFollow').textContent = String(rows.filter((r) => r.needsFollowUp).length);

  listEl.innerHTML = '';
  emptyEl.style.display = rows.length ? 'none' : 'block';
  for (const r of rows) listEl.appendChild(renderRow(r));
}

function fmtDate(d) {
  if (!d) return '—';
  const w = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}(${w}) ${hh}:${mm}`;
}

function renderRow(r) {
  const row = document.createElement('div');
  row.className = 'row' + (r.needsFollowUp ? ' follow' : '');

  const head = document.createElement('div');
  head.className = 'row-head';
  head.appendChild(span('name', r.name));
  head.appendChild(span('date', fmtDate(r.startedAt)));
  if (r.unit) head.appendChild(span('unit', r.unit));
  head.appendChild(span('hint', `ヒント ${r.hintCount}`));
  if (r.hasImage) head.appendChild(span('pic', '📷'));
  if (r.needsFollowUp) head.appendChild(span('badge-follow', '要フォロー'));
  row.appendChild(head);

  const summary = document.createElement('div');
  summary.className = 'summary' + (r.summary ? '' : ' empty');
  summary.textContent = r.summary ? `📝 ${r.summary}` : '（まとめなし）';
  row.appendChild(summary);

  // 対話全文(取得済みデータから描画。クリックで開閉)
  const detail = document.createElement('div');
  detail.className = 'detail';
  for (const m of r.messages) {
    const b = document.createElement('div');
    b.className = 'msg ' + (m.role === 'user' ? 'user' : 'assistant');
    b.appendChild(span('who', m.role === 'user' ? r.name : 'AI'));
    if (m.text) {
      const body = document.createElement('div');
      body.textContent = m.text;
      b.appendChild(body);
    }
    if (m.hasImage) {
      const tag = document.createElement('div');
      tag.className = 'imgtag';
      tag.textContent = '📷 写真を送信';
      b.appendChild(tag);
    }
    detail.appendChild(b);
  }
  row.appendChild(detail);

  row.addEventListener('click', () => detail.classList.toggle('show'));
  return row;
}

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}
