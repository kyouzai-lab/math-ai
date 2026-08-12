// ============================================================================
// チャット画面のロジック
// ----------------------------------------------------------------------------
// - 単元をえらんで対話開始 -> students/{uid}/logs/{logId} を作成
// - 送信のたびに Cloudflare Worker(Gemini中継)へ fetch し、AIの応答を表示
// - 1ターンごとに Firestore のログドキュメントへ反映(自分のuid配下のみ)
// - CLAUDE.md のログ設計に従い、AI応答の文字列マッチで needsFollowUp / summary を判定
//   ・needsFollowUp: 「先生と一緒に確認してみよう」を含む
//   ・summary: 「まとめてみよう」を含むAI応答の直後の、子どもの発言をそのまま保存
//
// ※ Worker のAPIを叩くだけ。チューター用プロンプトには一切触れない(Worker側の管轄)。
// ※ Firestore への書き込みは auth.currentUser.uid 配下のみ。
// ============================================================================

import {
  auth, db,
  onAuthStateChanged, signOut,
  collection, addDoc, updateDoc, doc,
  serverTimestamp, Timestamp,
} from './firebase-config.js';

// Cloudflare Worker(Gemini中継)のエンドポイント
const WORKER_URL = 'https://sansu-ai-proxy.math-ai-teacher.workers.dev';

// ログ検出フレーズ(CLAUDE.md のログ設計で固定。文言を変えない)
const PHRASE_FOLLOWUP = '先生と一緒に確認してみよう';
const PHRASE_SUMMARY = 'まとめてみよう';

const MAX_MESSAGE_CHARS = 2000;

// ---- DOM ----
const startPanel = document.getElementById('startPanel');
const chatBody = document.getElementById('chatBody');
const inputBar = document.getElementById('inputBar');
const endBar = document.getElementById('endBar');
const unitSelect = document.getElementById('unitSelect');
const otherWrap = document.getElementById('otherWrap');
const unitInput = document.getElementById('unitInput');
const startBtn = document.getElementById('startBtn');
const startNotice = document.getElementById('startNotice');
const msgInput = document.getElementById('msgInput');
const sendBtn = document.getElementById('sendBtn');
const endBtn = document.getElementById('endBtn');
const logoutBtn = document.getElementById('logoutBtn');
const photoBtn = document.getElementById('photoBtn');
const fileInput = document.getElementById('fileInput');
const pendingPreview = document.getElementById('pendingPreview');
const pendingImg = document.getElementById('pendingImg');
const cancelImgBtn = document.getElementById('cancelImgBtn');
const photoNote = document.getElementById('photoNote');

// ---- セッション状態 ----
let uid = null;
let logRef = null;                // 現在のログドキュメント参照
const state = {
  unit: '',
  messages: [],                   // {role:'user'|'assistant', text, at: Timestamp}
  hintCount: 0,
  needsFollowUp: false,
  summary: '',
  awaitingSummary: false,         // 直前のAI応答が「まとめてみよう」を含んだか
  assistantTurns: 0,
  ended: false,
  pendingImage: null,             // 送信予定の画像 {mimeType, dataUrl, base64}(表示・送信用。保存はしない)
  hasImage: false,                // このセッションで写真を送ったか(Firestoreに残す印)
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

// ---- 単元プルダウン ----
// 「5年生までの内容」を選んだときだけ自由入力欄を表示する
unitSelect.addEventListener('change', () => {
  const isOther = unitSelect.value === '__other__';
  otherWrap.style.display = isOther ? 'block' : 'none';
  startNotice.classList.remove('show');
  if (isOther) unitInput.focus();
});

function showNotice(el, msg) { el.textContent = msg; el.classList.add('show'); }

// ---- 対話開始 ----
startBtn.addEventListener('click', async () => {
  startNotice.classList.remove('show');

  // 単元を決定(プルダウン。__other__ のときだけ自由入力)
  const sel = unitSelect.value;
  let unit;
  if (!sel) { showNotice(startNotice, 'たんげん を えらんでね。'); return; }
  if (sel === '__other__') {
    unit = unitInput.value.trim();
    if (!unit) { showNotice(startNotice, 'たんげんを かいてね。'); return; }
  } else {
    unit = sel;
  }
  if (!uid) { showNotice(startNotice, 'まって、じゅんびちゅうだよ。もういちど おしてね。'); return; }

  startBtn.disabled = true;
  try {
    state.unit = unit;
    logRef = await addDoc(collection(db, 'students', uid, 'logs'), {
      unit,
      startedAt: serverTimestamp(),
      endedAt: null,
      messages: [],
      hintCount: 0,
      needsFollowUp: false,
      summary: '',
      hasImage: false,
    });

    startPanel.style.display = 'none';
    chatBody.style.display = 'flex';
    inputBar.style.display = 'flex';
    endBar.style.display = 'block';
    photoNote.style.display = 'block';

    // 単元バナー + はじめの声かけ
    const banner = document.createElement('div');
    banner.className = 'unit-banner';
    banner.textContent = `たんげん: ${unit}`;
    chatBody.appendChild(banner);
    renderBubble('ai', 'こんにちは!きょうは どこで つまずいているか おしえてね。どんな もんだいかな?');
    msgInput.focus();
  } catch (_) {
    showNotice(startNotice, 'はじめられなかったよ。もういちど ためしてね。');
    startBtn.disabled = false;
  }
});

// ---- 吹き出し描画 ----
function renderBubble(who, text, imageDataUrl) {
  const div = document.createElement('div');
  div.className = `bubble ${who === 'me' ? 'me' : 'ai'}`;
  const label = document.createElement('div');
  label.className = 'who';
  label.textContent = who === 'me' ? 'きみ' : 'AIせんせい';
  div.appendChild(label);
  if (text) {
    const body = document.createElement('div');
    body.textContent = text;
    div.appendChild(body);
  }
  if (imageDataUrl) {
    const img = document.createElement('img');
    img.className = 'photo';
    img.alt = 'おくった しゃしん';
    img.src = imageDataUrl;
    div.appendChild(img);
  }
  chatBody.appendChild(div);
  chatBody.scrollTop = chatBody.scrollHeight;
  return div;
}

// ---- 送信 ----
async function send() {
  const text = msgInput.value.trim();
  const image = state.pendingImage;
  if ((!text && !image) || state.ended) return;
  if (text.length > MAX_MESSAGE_CHARS) {
    renderBubble('ai', 'ちょっと ながすぎるみたい。みじかく わけて おしえてね。');
    return;
  }

  // Worker へ渡す会話履歴(この発言より前のやりとり。画像は履歴に含めない)
  const history = state.messages.map((m) => ({ role: m.role, text: m.text }));

  // 児童発言を状態に反映(「まとめてみよう」直後の“発言”を summary に。画像のみのときは対象外)
  if (state.awaitingSummary && text) {
    state.summary = text;
    state.awaitingSummary = false;
  }
  // ★ メッセージには画像本体を保存しない。送った印(hasImage)だけ残す。
  state.messages.push({ role: 'user', text, at: Timestamp.now(), ...(image ? { hasImage: true } : {}) });
  if (image) state.hasImage = true;
  renderBubble('me', text, image ? image.dataUrl : null);
  msgInput.value = '';
  autoGrow();
  clearPendingImage();

  sendBtn.disabled = true;
  msgInput.disabled = true;
  const typing = document.createElement('div');
  typing.className = 'typing';
  typing.textContent = 'AIせんせいが かんがえているよ…';
  chatBody.appendChild(typing);
  chatBody.scrollTop = chatBody.scrollHeight;

  try {
    // 画像がある場合のみ image を付ける(Worker は画像を保存せず Gemini に渡すだけ)
    const body = { studentMessage: text, conversationHistory: history };
    if (image) body.image = { mimeType: image.mimeType, data: image.base64 };
    const res = await fetch(WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    typing.remove();

    if (!res.ok || !data.reply) {
      renderBubble('ai', 'うまく おへんじ できなかったよ。もういちど そうしんしてみてね。');
    } else {
      const reply = data.reply;
      state.assistantTurns += 1;
      // hintCount: 状況把握(最初の応答)は数えず、ヒント提示からカウント(近似)
      state.hintCount = Math.max(0, state.assistantTurns - 1);
      if (reply.includes(PHRASE_FOLLOWUP)) state.needsFollowUp = true;
      if (reply.includes(PHRASE_SUMMARY)) state.awaitingSummary = true;
      state.messages.push({ role: 'assistant', text: reply, at: Timestamp.now() });
      renderBubble('ai', reply);
      await saveLog();
    }
  } catch (_) {
    typing.remove();
    renderBubble('ai', 'うまく そうしん できなかったよ。もういちど ためしてね。');
  } finally {
    sendBtn.disabled = false;
    msgInput.disabled = false;
    msgInput.focus();
  }
}

// ---- Firestore へ反映(1ターンごと) ----
async function saveLog() {
  if (!logRef) return;
  try {
    await updateDoc(logRef, {
      messages: state.messages,
      hintCount: state.hintCount,
      needsFollowUp: state.needsFollowUp,
      summary: state.summary,
      hasImage: state.hasImage,
    });
  } catch (_) {
    // 記録の失敗は子どもの体験を止めない。個人情報は出さない。
    console.warn('log_save_failed');
  }
}

// ---- 対話おわる ----
endBtn.addEventListener('click', async () => {
  if (!logRef || state.ended) { window.location.href = 'review.html'; return; }
  state.ended = true;
  endBtn.disabled = true;
  try {
    await updateDoc(logRef, { endedAt: serverTimestamp() });
  } catch (_) { console.warn('log_end_failed'); }
  window.location.href = 'review.html';
});

// ---- 入力欄まわり ----
sendBtn.addEventListener('click', send);
msgInput.addEventListener('keydown', (e) => {
  // Enterで送信 / Shift+Enterで改行(スマホは送信ボタン主体)
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
function autoGrow() {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
}
msgInput.addEventListener('input', autoGrow);

// ---- 写真送信 ----
photoBtn.addEventListener('click', () => fileInput.click());
cancelImgBtn.addEventListener('click', clearPendingImage);

fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = ''; // 同じ写真を選び直せるように
  if (!file) return;
  try {
    const dataUrl = await compressImage(file);
    state.pendingImage = { mimeType: 'image/jpeg', dataUrl, base64: dataUrl.split(',')[1] };
    pendingImg.src = dataUrl;
    pendingPreview.style.display = 'flex';
  } catch (_) {
    // 個人情報は出さない
    renderBubble('ai', 'しゃしんを うまく よみこめなかったよ。もういちど とってね。');
  }
});

function clearPendingImage() {
  state.pendingImage = null;
  pendingImg.removeAttribute('src');
  pendingPreview.style.display = 'none';
}

// クライアント側で圧縮・リサイズ(長辺1600px / 目安1MB前後のJPEG)
async function compressImage(file) {
  let bitmap;
  try {
    // EXIF の向きを反映
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (_) {
    bitmap = await createImageBitmap(file);
  }
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();

  // 目安1MBに収まるよう、大きければ品質を下げて再エンコード
  let quality = 0.8;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 1_400_000 && quality > 0.4) {
    quality -= 0.15;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}
