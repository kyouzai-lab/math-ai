// ============================================================================
// まとめ→ふりかえり 統合フロー(子ども側)
// ----------------------------------------------------------------------------
// 「1セッション・1会話履歴」で、フェーズ1(まとめAI)→フェーズ2(ふりかえりコーチ)を
// 同じ画面・同じ history のまま進める。フェーズは Worker へ渡す mode で切り替える。
//
//   フェーズ1(summary): 視点1〜5を子どもが選ぶ → まとめAIが深掘り
//        ↓ 移行トリガー: まとめAI応答に ○ ▲ × の3記号がそろったら reflection へ
//   フェーズ2(reflection): ○▲×の自己評価 → ふりかえりコーチが理由を問い、視点で深掘り
//        ↓ 「おわる」で teacherSummary(教員向け一言要約)を裏側で生成・保存
//
// ※ Worker はプロンプトを選ぶだけ。phase の管理と Firestore 書き込みはフロント側の責務
//   (CLAUDE.md「Worker は Firestore に触らない」を維持)。
// ※ 移行トリガーは文字列マッチのため取りこぼし得る。フォールバックとして
//   「ふりかえりに すすむ」ボタンを用意し、検知されなくても手動で先へ進める。
// ============================================================================

import {
  auth, db,
  onAuthStateChanged, signOut,
  collection, addDoc, updateDoc,
  serverTimestamp, Timestamp,
} from './firebase-config.js';

const WORKER_URL = 'https://sansu-ai-proxy.math-ai-teacher.workers.dev';
const MAX_MESSAGE_CHARS = 2000;

// 視点1〜5(表示ラベルは子ども向けの短い言い回し。番号は設計書の視点1〜5に対応)
const VIEWPOINTS = {
  1: '同じところ・ちがうところ',
  2: '前の学習と にている(ちがう)ところ',
  3: '何度も つかってきたこと',
  4: 'どんなときでも つかえること',
  5: 'どう つかうか・考え方のまとめ',
};

// ---- DOM ----
const el = (id) => document.getElementById(id);
const startPanel = el('startPanel');
const unitGrid = el('unitGrid');
const startBtn = el('startBtn');
const startNotice = el('startNotice');
const chatBody = el('chatBody');
const viewpointPanel = el('viewpointPanel');
const viewpointGrid = el('viewpointGrid');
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
const state = {
  phase: 'summary',            // 'summary' | 'reflection'
  unit: '',
  selectedViewpoint: null,     // 1〜5
  summaryContent: '',          // まとめフェーズでの子どもの発言(教員・集約用)
  evaluation: '',              // '○' | '▲' | '×'
  teacherSummary: '',          // 終了時に生成
  messages: [],                // {role:'user'|'assistant', text, at}
  busy: false,
  ended: false,
};

// ---- 認証ガード ----
onAuthStateChanged(auth, (user) => {
  if (!user) { window.location.replace('index.html'); return; }
  uid = user.uid;
});

logoutBtn.addEventListener('click', async () => {
  try { await signOut(auth); } catch (_) { /* noop */ }
  window.location.replace('index.html');
});

function showNotice(msg) { startNotice.textContent = msg; startNotice.classList.add('show'); }

// ---- 単元ボタン ----
let selectedUnit = '';
unitGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.unit-btn');
  if (!btn) return;
  selectedUnit = btn.dataset.unit;
  unitGrid.querySelectorAll('.unit-btn').forEach((b) => b.classList.remove('selected'));
  btn.classList.add('selected');
  startNotice.classList.remove('show');
});

// ---- 開始 ----
startBtn.addEventListener('click', async () => {
  startNotice.classList.remove('show');
  if (!selectedUnit) { showNotice('単元を 選んでね。'); return; }
  if (!uid) { showNotice('まって、準備中だよ。もう一度 押してね。'); return; }

  startBtn.disabled = true;
  try {
    state.unit = selectedUnit;
    logRef = await addDoc(collection(db, 'students', uid, 'logs'), {
      unit: state.unit,
      phase: 'summary',
      selectedViewpoint: null,
      summaryContent: '',
      evaluation: '',
      teacherSummary: '',
      startedAt: serverTimestamp(),
      endedAt: null,
      messages: [],
      // 教師ダッシュボード/振り返り画面の既存フィールドとの互換のため既定値も持たせる
      hintCount: 0,
      needsFollowUp: false,
      summary: '',
    });

    startPanel.style.display = 'none';
    chatBody.style.display = 'flex';

    const banner = document.createElement('div');
    banner.className = 'unit-banner';
    banner.textContent = `単元: ${state.unit}`;
    chatBody.appendChild(banner);

    // まとめAIの入口(視点選択をUIで提示。AI応答は視点を選んでから)
    renderBubble('ai', `学んできたことを まとめましょう。\n今日 勉強した「${state.unit}」を、どの 見方で ふりかえる? 下から 1つ えらんでね。`);
    viewpointPanel.style.display = 'block';
  } catch (_) {
    showNotice('始められなかったよ。もう一度 ためしてね。');
    startBtn.disabled = false;
  }
});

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

// ---- 視点を選ぶ(フェーズ1) ----
viewpointGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.choice-btn');
  if (!btn || state.busy) return;
  const vp = Number(btn.dataset.vp);
  state.selectedViewpoint = vp;
  viewpointPanel.style.display = 'none';

  const label = VIEWPOINTS[vp];
  renderBubble('me', `「視点${vp}: ${label}」で 考えたい`);
  // まとめAIへ最初の一手(単元＋選んだ視点を伝える)
  sendToAI(`今日は「${state.unit}」を 勉強したよ。視点${vp}（${label}）で ふりかえりたい。`, 'summary');

  // 入力欄を開放。移行トリガーの取りこぼし対策に「すすむ」ボタンも出す。
  inputBar.style.display = 'flex';
  advanceBar.style.display = 'block';
  msgInput.focus();
});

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
  if (!text || state.busy || state.ended) return;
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
      await updateDoc(logRef, { teacherSummary: state.teacherSummary });
    }
  } catch (_) {
    console.warn('teacher_summary_failed');
  }
}
