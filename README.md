Realtime 英語瞬間英作文 MVP
================================

概要
----
OpenAI Realtime API (WebRTC) を使った最小構成の英語学習プロトタイプです。サーバは Node 標準モジュールのみで動作し、ブラウザからマイク入力を Realtime にストリーミングして音声・テキストで応答を受け取ります。

要件
----
- Node.js 18.17 以上（`fetch` がグローバルに存在すること）
- OpenAI API キー（環境変数 `OPENAI_API_KEY`）

セットアップ
--------
1. `.env` を作成してキーを保存（または環境変数で設定）:
   - `.env` の例: `OPENAI_API_KEY=sk-...`
   - 直接環境変数で設定する場合（macOS/Linux）: `export OPENAI_API_KEY=sk-...`
2. 開発サーバを起動:
   - `npm run dev` または `node server/server.js`
3. ブラウザで `http://localhost:3000` を開く → `Start Practice` を押す

構成
----
- `server/server.js`: 静的ファイル配信と `/api/session` エンドポイント。
  - `POST /api/session` は `https://api.openai.com/v1/realtime/sessions` を呼び出し、短期クライアントシークレット（エフェメラル）を払い出します。
- `public/index.html`: 最小UI。
- `public/main.js`: WebRTC の SDP 交換、DataChannel イベント、字幕表示。

メモ
----
- ブラウザから OpenAI へは WebRTC で直接接続します（APIキーはサーバ側のみ）。
- UI は最小限です。イベントログに JSON をそのまま表示している箇所があります。
- うまく接続できない場合、ダミーのビデオトラック挿入が役立ちます（`main.js`）。

次の拡張候補
-----------
- 出題データベース（難易度/文法タグ）とツール呼び出し
- 採点 JSON の整形と UI 可視化
- SRS（間隔反復）と学習履歴保存
