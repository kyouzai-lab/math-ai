// ============================================================================
// Firebase 初期化 & 再エクスポート(1箇所に集約)
// ----------------------------------------------------------------------------
// - Firebase modular SDK(v11)を CDN から ESM で読み込む。
//   ※ 静的 import の指定子は文字列リテラルのみ許されるため、URL は直書き。
//     SDK バージョンを上げるときは、この3つの import URL の "11.0.0" をまとめて変更する。
// - 各画面(auth.js / chat.js / review.js)は、このファイルから必要な関数を import する。
//
// ★ firebaseConfig の値は Firebase Console → プロジェクトの設定 → マイアプリ(ウェブ)
//    に表示される値に置き換えてください。apiKey は「公開情報」で、実際の保護は
//    Firestore セキュリティルールが行います(README 参照)。
// ============================================================================

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  setPersistence,
  browserLocalPersistence,
} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js';
import {
  getFirestore,
  collection,
  addDoc,
  updateDoc,
  doc,
  getDocs,
  query,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';

// ── ここを自分のプロジェクトの値に置き換える ──────────────────────
export const firebaseConfig = {
  apiKey: 'AIzaSyBfI6YFBzUZdMZQ_4vObQo8j9YyBMUjMM8',
  authDomain: 'math-help-ai-d05ec.firebaseapp.com',
  projectId: 'math-help-ai-d05ec',
  storageBucket: 'math-help-ai-d05ec.firebasestorage.app',
  messagingSenderId: '914604290309',
  appId: '1:914604290309:web:2705531f74abb2cc16076c',
};

if (firebaseConfig.apiKey.startsWith('REPLACE_WITH')) {
  // 個人情報は出さない。設定漏れの気づき用の警告のみ。
  console.warn('[setup] web/js/firebase-config.js の firebaseConfig を実際の値に置き換えてください。');
}

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// ブラウザにログイン状態を保持(ページ遷移しても維持)
setPersistence(auth, browserLocalPersistence).catch(() => { /* 非対応環境は既定のまま */ });

// 各画面が使う API を再エクスポート(バージョン集約のため)
export {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  collection,
  addDoc,
  updateDoc,
  doc,
  getDocs,
  query,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
};
