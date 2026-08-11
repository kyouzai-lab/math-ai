// ============================================================================
// 教師ログイン
// ----------------------------------------------------------------------------
// ゆぐ自身のメール/パスワードでログイン。ログイン後は dashboard.html へ。
// 「教師かどうか(teachers/{uid} の存在)」の認可チェックは dashboard 側で行う。
// ============================================================================

import { auth, onAuthStateChanged, signInWithEmailAndPassword } from './firebase-config.js';

const form = document.getElementById('loginForm');
const btn = document.getElementById('loginBtn');
const notice = document.getElementById('notice');

function showNotice(msg) {
  notice.textContent = msg;
  notice.classList.add('show');
}

// すでにログイン済みならダッシュボードへ
onAuthStateChanged(auth, (user) => {
  if (user) window.location.replace('dashboard.html');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  notice.classList.remove('show');

  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  if (!email || !password) {
    showNotice('メールアドレスとパスワードを入力してください。');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'ログイン中…';
  try {
    await signInWithEmailAndPassword(auth, email, password);
    window.location.replace('dashboard.html');
  } catch (err) {
    // 内部情報は見せない。エラー種別は console にも出さない。
    showNotice('ログインできませんでした。メールアドレスとパスワードを確認してください。');
    btn.disabled = false;
    btn.textContent = 'ログイン';
  }
});
