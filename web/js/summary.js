// ============================================================================
// まとめ→ふりかえり 統合フロー(子ども側)
// ----------------------------------------------------------------------------
// 「1セッション・1会話履歴」で、フェーズ1(まとめAI)→フェーズ2(ふりかえりコーチ)を
// 同じ画面・同じ history のまま進める。フェーズは Worker へ渡す mode で切り替える。
//
//   入口: 単元選択も視点5択もさせず、「今日の算数、どんなことを勉強したかな?」から会話開始。
//   フェーズ1(summary): まとめAIが会話内容を聞いて、視点(1〜5)を1つだけ自然に差し込む。
//        ↓ 移行トリガー: まとめAI応答に ○ ▲ × の3記号がそろったら reflection へ
//   フェーズ2(reflection): ○▲×の自己評価 → ふりかえりコーチが理由を問い、視点で深掘り
//        ↓ 「おわる」で teacherSummary(教員向け一言要約)を裏側で生成・保存
//
// 単元(unit)は子どもに聞かない。同じ児童の同じ日のチューター(chat.html)ログに
// 単元が記録されていれば、そこから自動で紐付ける。無ければ classDate(日付)のみで管理。
//
// ※ Worker はプロンプトを選ぶだけ。phase の管理と Firestore 書き込みはフロント側の責務。
// ※ 移行トリガーは文字列マッチのため取りこぼし得る。フォールバックとして
//   「ふりかえりに すすむ」ボタンを用意し、検知されなくても手動で先へ進める。
// ============================================================================

import {
  auth, db,
  onAuthStateChanged, signOut,
  collection, addDoc, updateDoc,
  getDocs, query, orderBy, limit,
  serverTimestamp, Timestamp,
} from './firebase-config.js';

const WORKER_URL = 'https://sansu-ai-proxy.math-ai-teacher.workers.dev';
const MAX_MESSAGE_CHARS = 2000;

// ---- DOM ----
const el = (id) => document.getElementById(id);
const chatBody = el('chatBody');
const advanceBar = el('advanceBar');
const advanceBtn = el('advanceBtn');
const evalPanel = el('evalPanel');
const inputBar = el('inputBar');
const msgInput = el('msgInput');
const sendBtn = el('sendBtn');
const endBar = el('endBar');
const endBtn = el('endBtn');
const logoutBtn = el('logoutBtn');

// ---- セッション状態 ----
let uid = null;
let logRef = null;
let started = false;
const state = {
  phase: 'summary',            // 'summary' | 'reflection'
  unit: '',                    // チューターログから自動紐付け(無ければ空)
  classDate: '',               // 授業日 "YYYY-MM-DD"(集約の絞り込みキー)
  selectedViewpoint: null,     // 視点1〜5。teacherSummary生成時にAIが判定して記録(仕様確定待ち)
  summaryContent: '',          // まとめフェーズでの子どもの発言(集約・教員用)
  evaluation: '',              // '○' | '▲' | '×'
  teacherSummary: '',          // 終了時に生成
  messages: [],                // {role:'user'|'assistant', text, at}
  busy: false,
  ended: false,
};

// ---- 認証ガード → そのまま会話を開始 ----
onAuthStateChanged(auth, (user) => {
  if (!user) { window.location.replace('index.html'); return; }
  uid = user.uid;
  if (!started) { started = true; autoStart(); }
});

logoutBtn.addEventListener('click', async () => {
  try { await signOut(auth); } catch (_) { /* noop */ }
  window.location.replace('index.html');
});

// ローカル日付 "YYYY-MM-DD"
function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// 同じ児童の同じ日のチューターログ(phase を持たないログ)から最新の unit を拾う。
// 教員の集計用。児童は自分のログを read 可能(既存ルール)。読み取り数は上限で抑える。
async function inferUnitFromTutorLogs(studentUid, classDate) {
  try {
    const qs = await getDocs(
      query(collection(db, 'students', studentUid, 'logs'), orderBy('startedAt', 'desc'), limit(20)),
    );
    for (const d of qs.docs) {
      const data = d.data();
      if (data.phase) continue;                         // まとめ/ふりかえりログは除外(チューターログのみ)
      const u = typeof data.unit === 'string' ? data.unit : '';
      if (!u) continue;
      const ts = data.startedAt && typeof data.startedAt.toDate === 'function' ? data.startedAt.toDate() : null;
      if (ts && localDateStr(ts) === classDate) return u;   // 同日の最新チューターログの単元
    }
  } catch (_) { /* 読めなくても致命ではない。単元なしで続行 */ }
  return '';
}

// ---- 開始(認証確定後に自動で) ----
async function autoStart() {
  state.classDate = localDateStr(new Date());
  try {
    state.unit = await inferUnitFromTutorLogs(uid, state.classDate);
    logRef = await addDoc(collection(db, 'students', uid, 'logs'), {
      unit: state.unit,           // 自動紐付け(無ければ '')
      classDate: state.classDate,
      phase: 'summary',
      selectedViewpoint: null,
      summaryContent: '',
      evaluation: '',
      teacherSummary: '',
      startedAt: serverTimestamp(),
      endedAt: null,
      messages: [],
      // 既存の振り返り画面/教師ダッシュボードのフィールドと互換のため既定値も持たせる
      hintCount: 0,
      needsFollowUp: false,
      summary: '',
    });
  } catch (_) {
    renderBubble('ai', 'ごめんね、うまく 始められなかったよ。ページを 開き直してね。');
    return;
  }

  // まとめAIの入口(単元も視点も聞かず、そのまま会話を始める)
  renderBubble('ai', '今日の 算数、どんなことを 勉強したかな?');
  inputBar.style.display = 'flex';
  advanceBar.style.display = 'block';   // 移行トリガー取りこぼし用の手動ボタン
  msgInput.focus();
}

// ---- 吹き出し ----
function renderBubble(who, text) {
  const div = document.createElement('div');
  div.className = `bubble ${who === 'me' ? 'me' : 'ai'}`;
  const label = document.createElement('div');
  label.className = 'who';
  label.textContent = who === 'me' ? 'きみ' : 'AI先生';
  div.appendChild(label);
  const body = document.createElement('div');
  body.textContent = text;
  div.appendChild(body);
  chatBody.appendChild(div);
  chatBody.scrollTop = chatBody.scrollHeight;
  return div;
}

function renderDivider(text) {
  const d = document.createElement('div');
  d.className = 'phase-divider';
  d.textContent = text;
  chatBody.appendChild(d);
  chatBody.scrollTop = chatBody.scrollHeight;
}

// ---- ○▲× を選ぶ(フェーズ2) ----
evalPanel.addEventListener('click', (e) => {
  const btn = e.target.closest('.eval-btn');
  if (!btn || state.busy) return;
  const mark = btn.dataset.eval;
  state.evaluation = mark;
  evalPanel.style.display = 'none';

  renderBubble('me', mark);
  // ふりかえりコーチへ(会話は分断しない = フェーズ1の history も渡す)
  sendToAI(mark, 'reflection');

  inputBar.style.display = 'flex';
  endBar.style.display = 'block';
  msgInput.focus();
});

// ---- 自由入力の送信 ----
async function onSend() {
  const text = msgInput.value.trim();
  if (!text || state.busy || state.ended || !logRef) return;
  if (text.length > MAX_MESSAGE_CHARS) {
    renderBubble('ai', 'ちょっと 長すぎるみたい。短く 分けて 教えてね。');
    return;
  }
  renderBubble('me', text);
  // まとめフェーズでの子どもの発言は summaryContent として蓄える(最新の発言で更新)
  if (state.phase === 'summary') state.summaryContent = text;
  msgInput.value = '';
  autoGrow();
  await sendToAI(text, state.phase);
}

sendBtn.addEventListener('click', onSend);
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); }
});
function autoGrow() {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
}
msgInput.addEventListener('input', autoGrow);

// ---- Worker 呼び出し(mode でプロンプトを切替) ----
async function sendToAI(userText, mode) {
  // この発言より前のやりとりを履歴として渡す
  const history = state.messages.map((m) => ({ role: m.role, text: m.text }));
  state.messages.push({ role: 'user', text: userText, at: Timestamp.now() });

  // ★ 子どもの発言は、AI応答の成否に関わらずこの時点で必ず保存する。
  //   (AI生成が失敗しても発言が消えない/未保存にならないことを保証する。
  //    後続の保存との順序を守るため await する = 児童の“自分の発言”表示は既に完了済み)
  await saveLog();

  state.busy = true;
  setInputEnabled(false);
  const typing = document.createElement('div');
  typing.className = 'typing';
  typing.textContent = 'AI先生が 考えているよ…';
  chatBody.appendChild(typing);
  chatBody.scrollTop = chatBody.scrollHeight;

  try {
    const res = await fetch(WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, studentMessage: userText, conversationHistory: history }),
    });
    const data = await res.json().catch(() => ({}));
    typing.remove();

    if (!res.ok || !data.reply) {
      renderBubble('ai', 'うまく お返事 できなかったよ。もう一度 送信してみてね。');
    } else {
      const reply = data.reply;
      state.messages.push({ role: 'assistant', text: reply, at: Timestamp.now() });
      renderBubble('ai', reply);
      await saveLog();

      // フェーズ1のあいだだけ、移行トリガー(○▲×がそろった問いかけ)を検知
      if (state.phase === 'summary' && isTransition(reply)) {
        goReflection();
      }
    }
  } catch (_) {
    typing.remove();
    renderBubble('ai', 'うまく 送信 できなかったよ。もう一度 ためしてね。');
  } finally {
    state.busy = false;
    setInputEnabled(true);
    if (!state.ended) msgInput.focus();
  }
}

function setInputEnabled(on) {
  sendBtn.disabled = !on;
  msgInput.disabled = !on;
}

// 移行トリガー: まとめAIは締めで「○（できた）▲（すこしできた）×（できなかった）」と
// 3記号をそろえて投げかける。○ ▲ × がすべて含まれたら達成とみなす(言い回しの揺れに強い)。
function isTransition(reply) {
  return reply.includes('○') && reply.includes('▲') && reply.includes('×');
}

// ---- フェーズ2へ ----
function goReflection() {
  if (state.phase === 'reflection') return;
  state.phase = 'reflection';
  advanceBar.style.display = 'none';
  inputBar.style.display = 'none';   // 記号入力までコーチは助言しない
  renderDivider('ここから ふりかえり');
  evalPanel.style.display = 'block';
  saveLog();
}

// 取りこぼし対策の手動移行
advanceBtn.addEventListener('click', () => {
  if (state.busy) return;
  goReflection();
});

// ---- 保存(1ターンごと) ----
async function saveLog() {
  if (!logRef) return;
  try {
    await updateDoc(logRef, {
      phase: state.phase,
      selectedViewpoint: state.selectedViewpoint,
      summaryContent: state.summaryContent,
      evaluation: state.evaluation,
      messages: state.messages,
      // 既存画面互換: summary には まとめ発言を入れておく
      summary: state.summaryContent,
    });
  } catch (_) {
    console.warn('summary_log_save_failed');
  }
}

// ---- おわる → teacherSummary を裏側で生成・保存 ----
endBtn.addEventListener('click', async () => {
  if (state.ended) { window.location.href = 'review.html'; return; }
  state.ended = true;
  endBtn.disabled = true;
  setInputEnabled(false);
  inputBar.style.display = 'none';
  renderBubble('ai', '今日の ふりかえり、よく がんばったね。先生にも 伝えておくね。');

  try { await updateDoc(logRef, { endedAt: serverTimestamp() }); } catch (_) { /* noop */ }
  await generateTeacherSummary();
  window.location.href = 'review.html';
});

// 教員向け一言要約(50字程度)。子ども向け応答とは別の1回呼び出し。失敗しても子どもは止めない。
// 出力は「視点n｜…」で始まる約束。先頭の数字を selectedViewpoint として抜き出して保存する
// (パース失敗時は selectedViewpoint は null のまま。本文 teacherSummary は保存を続ける)。
async function generateTeacherSummary() {
  try {
    const history = state.messages.map((m) => ({ role: m.role, text: m.text }));
    if (history.length === 0) return;
    const res = await fetch(WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'teacherSummary', conversationHistory: history }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.reply) {
      state.teacherSummary = data.reply.trim();
      const m = state.teacherSummary.match(/^視点([1-5])/);
      if (m) state.selectedViewpoint = Number(m[1]);
      await updateDoc(logRef, {
        teacherSummary: state.teacherSummary,
        selectedViewpoint: state.selectedViewpoint,
      });
    }
  } catch (_) {
    console.warn('teacher_summary_failed');
  }
}
