// ============================================================================
// Firebase 初期化 & 再エクスポート(教師ダッシュボード用・1箇所に集約)
// ----------------------------------------------------------------------------
// - Firebase modular SDK(v11)を CDN から ESM で読み込む(URL 直書き=版数はここで管理)。
// - firebaseConfig は児童側(web/js/firebase-config.js)と同じプロジェクトの値。
//   apiKey は公開情報で、実際の保護は Firestore セキュリティルールが行う。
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
  collectionGroup,
  getDocs,
  getDoc,
  doc,
  query,
  orderBy,
  limit,
} from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyBfI6YFBzUZdMZQ_4vObQo8j9YyBMUjMM8',
  authDomain: 'math-help-ai-d05ec.firebaseapp.com',
  projectId: 'math-help-ai-d05ec',
  storageBucket: 'math-help-ai-d05ec.firebasestorage.app',
  messagingSenderId: '914604290309',
  appId: '1:914604290309:web:2705531f74abb2cc16076c',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

setPersistence(auth, browserLocalPersistence).catch(() => { /* 非対応環境は既定のまま */ });

export {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  collection,
  collectionGroup,
  getDocs,
  getDoc,
  doc,
  query,
  orderBy,
  limit,
};
