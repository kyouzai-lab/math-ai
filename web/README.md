# 算数相談AI — 児童用フロント(web)

小学6年生向けの静的サイト(GitHub Pages 配信・ビルド不要)。
Firebase client SDK で認証・Firestore を使い、AIとの通信は Cloudflare Worker 経由。
設計は [../CLAUDE.md](../CLAUDE.md)、担当範囲は [../.claude/agents/frontend-student.md](../.claude/agents/frontend-student.md) を参照。

## 画面

| ファイル | 画面 | 内容 |
|---|---|---|
| `index.html` / `js/auth.js` | ログイン | iPad横画面向け(左=入力欄／右=共有テンキー)。**出席番号・4桁PINの両方を数字テンキーで入力**(全角/半角の揺れ防止)。裏で 出席番号→`studentNN@sansu-ai.local`、4桁PIN→6文字(先頭ゼロ埋め、例 `0731`→`000731`)に変換して Firebase Auth に渡す。出席番号が2桁そろうと自動でパスワード欄へ切替、「みる」でPIN表示 |
| `chat.html` / `js/chat.js` | チャット | 単元を選んで対話開始 → Worker に fetch → 吹き出し表示 → `students/{uid}/logs` に1ターンごと保存。**問題文の写真送信**対応(カメラ/選択→クライアント圧縮→吹き出しにサムネイル) |
| `review.html` / `js/review.js` | 振り返り | 自分の過去ログを新しい順に一覧。タップで全文。要フォローはバッジ表示 |
| `js/firebase-config.js` | 共通 | Firebase 初期化・SDKバージョン集約・設定値 |
| `css/style.css` | 共通 | 薄いピンク系デザイン(CLAUDE.md準拠) |

## セットアップ

### 1. Firebase ウェブ設定を入れる(必須)

Firebase Console → **プロジェクトの設定 → マイアプリ → ウェブアプリ**（無ければ「アプリを追加」でウェブを作成）
に表示される設定値を、[js/firebase-config.js](js/firebase-config.js) の `firebaseConfig` に貼り付けます。

置き換えるのは `apiKey` / `messagingSenderId` / `appId` の3つ（`authDomain`/`projectId`/`storageBucket` は
`math-help-ai-d05ec` で設定済み。別プロジェクトなら合わせて変更）。

> `apiKey` は**公開されても問題ない識別子**です（フロントに含めてOK）。実際の保護は Firestore
> セキュリティルール（`../firestore.rules`）が行います。**Gemini APIキーはここには絶対に置かない**
> （それは Worker の secret 管轄）。

### 2. 依存関係(前提)

- **Firebase Authentication のメール/パスワードが有効**で、**児童アカウントが作成済み**であること
  （`../scripts/create-students.js`。手順は `../README.md`）。
- **Firestore ルール/インデックスがデプロイ済み**であること（`../firestore.rules` など）。
- **Cloudflare Worker がデプロイ済み**で、`js/chat.js` の `WORKER_URL` が正しいこと
  （現在: `https://sansu-ai-proxy.math-ai-teacher.workers.dev`）。
- Worker の `ALLOWED_ORIGIN` に、この web を配信するオリジンが含まれていること（CORS）。
  GitHub Pages なら例: `https://<ユーザー名>.github.io`。

### 3. ローカル確認

`file://` では ES モジュールが動かないため、簡易サーバで開きます。

```bash
cd web
python -m http.server 8080
# ブラウザで http://localhost:8080/ を開く
```

（ローカルで実際にログイン確認する場合は、Worker の `ALLOWED_ORIGIN` に
`http://localhost:8080` を一時的に足してください。）

### 4. GitHub Pages 配信

この `web/` の中身をリポジトリのルート（または `/docs`）に置いて Pages を有効化します。
配信オリジンを Worker の `ALLOWED_ORIGIN` に必ず追加してください。

## 変更してはいけないもの

- チューター用システムプロンプトの文言（Worker 側の管轄。フロントは Worker を叩くだけ）。
- 他の児童の uid パスへの書き込み（自分の `auth.currentUser.uid` 配下のみ）。
- Gemini APIキーをフロントに含めること（必ず Worker 経由）。

## ログの持ち方（CLAUDE.md 準拠）

- `needsFollowUp`: AI応答に「先生と一緒に確認してみよう」が含まれたら `true`。
- `summary`: AI応答に「まとめてみよう」が含まれた**直後の児童の発言**をそのまま保存。
- `hintCount`: AIのヒント提示ターン数の近似（最初の状況把握の応答は数えない実装）。
- `hasImage`: 写真を送信したセッションなら `true`。**画像本体は Firestore に一切保存しない**（送った印だけ）。
  Worker も画像を保存せず Gemini に渡すだけ。振り返り画面では 📷 の印で表示。
