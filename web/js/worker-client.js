// ============================================================================
// Cloudflare Worker(Gemini中継)の呼び出し口(chat.js / summary.js 共通)
// ----------------------------------------------------------------------------
// - ログインの証明として Firebase の ID トークンを Authorization: Bearer で付ける。
//   Worker 側はこのトークンの署名を確かめ、ログインしていないリクエストを断る。
// - getIdToken() は期限切れ(約1時間)なら自動で新しいトークンを取ってくる。
// - 失敗(ネットワーク等)は呼び出し側の try/catch でいつものエラー表示にする。
// ============================================================================

import { auth } from './firebase-config.js';

export const WORKER_URL = 'https://sansu-ai-proxy.math-ai-teacher.workers.dev';

export async function postToWorker(body) {
  const headers = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
  return fetch(WORKER_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}
