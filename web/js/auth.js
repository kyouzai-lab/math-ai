// ============================================================================
// ログイン画面のロジック(iPad横画面 / 共有テンキー)
// ----------------------------------------------------------------------------
// - 出席番号・パスワード(6桁のランダムな数字PIN)の両方を、右側の共有テンキーで入力する。
//   -> 全角/半角の揺れが起きない。子どもがキーボードを触らずに済む。
// - 出席番号は裏で studentNN@sansu-ai.local(2桁ゼロ埋め)に変換して
//   Firebase Authentication に渡す。命名規則は scripts/create-students.js と揃える。
// ============================================================================

import { auth, onAuthStateChanged, signInWithEmailAndPassword } from './firebase-config.js';

const EMAIL_DOMAIN = 'sansu-ai.local';
const PIN_LENGTH = 6; // 児童が打つ桁数(scripts/create-students.js と揃える)

// 出席番号 -> メールアドレス(例: 1 -> student01@sansu-ai.local)
function emailFromAttNo(attNo) {
  const n = String(parseInt(attNo, 10)).padStart(2, '0');
  return `student${n}@${EMAIL_DOMAIN}`;
}

// PIN -> Firebase 実パスワード(6文字未満なら先頭ゼロ埋め。create-students.js と同じ変換)
function pinToPassword(pin) {
  return pin.padStart(6, '0');
}

// ---- 状態 ----
const fields = { att: '', pin: '' };
let active = 'att';        // 現在テンキーが入力する欄
let pinVisible = false;

// ---- DOM ----
const form = document.getElementById('loginForm');
const btn = document.getElementById('loginBtn');
const notice = document.getElementById('notice');
const fieldAtt = document.getElementById('fieldAtt');
const fieldPin = document.getElementById('fieldPin');
const attDisplay = document.getElementById('attDisplay');
const pinDisplay = document.getElementById('pinDisplay');

function showNotice(msg) {
  notice.textContent = msg;
  notice.classList.add('show');
}

// ---- 表示更新 ----
function render() {
  // 出席番号
  if (fields.att) {
    attDisplay.textContent = `${fields.att} 番`;
    attDisplay.classList.remove('empty');
  } else {
    attDisplay.textContent = '選んでね';
    attDisplay.classList.add('empty');
  }
  // パスワード(伏せ字 or 数字)
  if (fields.pin) {
    pinDisplay.textContent = pinVisible ? fields.pin : '●'.repeat(fields.pin.length);
    pinDisplay.classList.remove('empty');
  } else {
    pinDisplay.textContent = '選んでね';
    pinDisplay.classList.add('empty');
  }
  // アクティブ欄のハイライト
  fieldAtt.classList.toggle('active', active === 'att');
  fieldPin.classList.toggle('active', active === 'pin');
}

function setActive(name) {
  active = name;
  notice.classList.remove('show');
  render();
}

// 欄タップで入力先を切り替え
fieldAtt.addEventListener('click', () => setActive('att'));
fieldPin.addEventListener('click', () => setActive('pin'));

// ---- テンキー ----
document.getElementById('numpad').addEventListener('click', (e) => {
  const key = e.target.closest('.numkey');
  if (!key) return;
  const k = key.dataset.key;
  notice.classList.remove('show');

  if (k === 'clear') {
    fields[active] = '';
  } else if (k === 'back') {
    fields[active] = fields[active].slice(0, -1);
  } else {
    // 数字入力(欄ごとのルール)
    if (active === 'att') {
      if (fields.att === '' && k === '0') { /* 先頭0は無視(出席番号は1始まり) */ }
      else if (fields.att.length < 2) fields.att += k; // 最大2桁
      // 2桁そろったら自動でパスワード欄へ
      if (fields.att.length === 2) active = 'pin';
    } else {
      if (fields.pin.length < PIN_LENGTH) fields.pin += k; // 最大 PIN_LENGTH 桁
    }
  }
  render();
});

// ---- パスワード「みる」トグル ----
document.getElementById('pwShow').addEventListener('change', (e) => {
  pinVisible = e.target.checked;
  render();
});

// すでにログイン済みならチャットへ
onAuthStateChanged(auth, (user) => {
  if (user) window.location.replace('chat.html');
});

// ---- ログイン ----
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  notice.classList.remove('show');

  if (!fields.att) { setActive('att'); showNotice('出席番号を ボタンで 選んでね。'); return; }
  if (fields.pin.length !== PIN_LENGTH) {
    setActive('pin');
    showNotice('パスワードは 6けたの 数字だよ。もう一度 入れてね。');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'ログイン中…';

  try {
    await signInWithEmailAndPassword(auth, emailFromAttNo(fields.att), pinToPassword(fields.pin));
    window.location.replace('chat.html');
  } catch (err) {
    // 具体的なエラー種別は子どもに見せず、やさしい文言に統一(内部情報は console にも出さない)
    showNotice('ログインできなかったよ。出席番号と パスワードを もう一度 確認してね。');
    btn.disabled = false;
    btn.textContent = 'ログイン';
  }
});

render();
