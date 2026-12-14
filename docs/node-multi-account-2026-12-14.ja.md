# Node移植＋1インスタンス複数アカウント改修（2026-12-14）

このフォークの `bd3e360`（Support direct pairing from Muse on macOS (#6)）を基点に、
Cloudflare Worker / Durable Object 前提だった MuseKnock を、常駐端末（Pixel 3a）上で
Node.js だけで動く形へ移植し、あわせて1つのインスタンスから複数の Muse アカウントへ
通知を送れるよう改修した記録。認証情報・設定値・トークンは含まない。

## 1. Node.js 移植（Cloudflare 依存の除去）

- `src/node-storage.ts`（新規）: `node:sqlite`（DatabaseSync、WAL）で Durable Object
  Storage を置き換え。SQL シム（exec/カーソル）、kv、blob、transactionSync、
  alarm の永続化＋タイマ再武装を提供する。
- `src/node-server.ts`（新規）: `node:http` サーバ。既定は `127.0.0.1:8787`
  （`HOST`/`PORT` で変更可、公開入口は作らない）。トンネル越しの公開 origin は
  `X-Forwarded-Proto`/`X-Forwarded-Host` から復元する。ソース検知
  （`inbox.pollSources()`）は5分間隔、配信 watchdog（`inbox.alarm()`）は60秒間隔。
  DB パスは `MUSEKNOCK_DB`（既定 `./museknock.db`）。
- `src/inbox.ts`: `DurableObject` 継承をやめ通常クラス化。`blockConcurrencyWhile` は
  `ready` promise に置換し、alarm は `storage.onAlarm` 経由で受ける。
- `src/link/chat.ts`: Workers の WebSocket upgrade（fetch + `response.webSocket`）を
  `ws` クライアントへ置換（Authorization ヘッダ付き）。モック差し替え用に
  `MUSE_LINK_URL_OVERRIDE` を追加。依存に `ws` / `@types/ws` を追加。
- `src/webhook.ts` / `src/mcp.ts` / `src/store.ts` / `src/circuit-breaker.ts`:
  `DurableObjectNamespace` / `DurableObjectStub` / `SqlStorage` 型を実体
  （`Inbox` / `NodeStorage`）へ置換。
- `src/credential-store.ts`: blob が `Uint8Array` で返る Node 側に合わせ、復号入力を
  `ArrayBuffer | Uint8Array` 両対応に。
- `src/index.ts`: Node サーバから使うため `app` を export。Worker 用 default export
  （fetch / scheduled）は削除したため、この版は Cloudflare Worker としてはデプロイ
  できない（Node 常駐専用）。
- `tsconfig.build.json`（新規）: `src` を `dist/` へ JS ビルドする設定
  （NodeNext、相対 import 拡張子の書き換え）。常駐端末へは事前ビルドを転送する想定。

## 2. ブラウザ認可（セットアップ）の不具合修正

- `src/browser-setup.ts`:
  - `registration_state === 'otp_sent'` のときはワンタイムコード入力を優先する
    （Google 連携アカウントには Muse パスワードが無い場合があるため）。
    パスワード入力は代替として残し、otp / password どちらの stage からでも
    両方を受け付ける。
  - CSRF クッキーの扱いを修正: 空値の削除マーカーを保持・再送せず、上流が設定した
    クッキージャーをそのまま保持する（本文の `csrf_token` でクッキーを上書きしない。
    上書き・欠落は次段で 403 `csrfFailed` になる）。
  - confirm 成功後の後段失敗ではセッションを error stage に固定する
    （資格情報は消費済みで、同じコードの再入力は 403 になるだけのため。
    回復は新しいセットアップリンク発行）。
  - 失敗段階を特定できる診断ログを追加（段階・ステータス・キー名・失敗フィールド名
    のみ。秘密値は出さない）。
- `src/muse-device.ts`: `homelinkNodeId()` を追加。端末IDは
  `homelink-<6桁hex>` 形式でなければスキーマに弾かれるが、Node 移植側の
  コンテキストIDは hex で始まらないため、そのまま切り出すと不正なIDになり、
  `device_token/mint` 成功後に資格情報を破棄していた。hex で始まらない場合は
  SHA-256 ハッシュの先頭6桁を使う。既存ペアリングのIDは変わらない。

## 3. 1インスタンス複数アカウント送信

元は1インスタンスにつき1ペアリング／1アクティブ宛先だった。アカウントごとに
別インスタンス・別ポートにする案は撤回し、1インスタンスから全アカウントへ
送れるようにした。アカウント数の上限は固定していない。

- `src/accounts.ts`（新規）: アカウント＝ラベル。設定は環境変数
  `MUSE_ACCOUNTS=label1,label2,...`（先頭が主アカウント＝既存ペアリング）。
  SDK トークンは主アカウントが従来の `MUSE_SDK_TOKEN`、追加分は
  `MUSE_SDK_TOKEN_<LABEL大文字>`。アカウント追加は設定追加のみでコード変更不要。
  nodeId はアカウントごとに分離（主は従来IDを維持、追加分は
  コンテキスト＋ラベルのハッシュから生成）。
- `src/inbox.ts`: ペアリング登録簿 kv `accounts-v1`（label → pairing）を保持。
  既存の `active-pairing` は主アカウントとしてそのまま移行し、資格情報は従来どおり
  暗号化ストア `device:<pairing>` にアカウントごと保存。追加アカウントの
  beginPairing / importPairing / resetSetup は「置換ではなく追加」として扱い、
  同一アカウントの再認可だけが置換になる。ブラウザ認可の ticket / session に
  account を持たせ、そのアカウントの SDK トークンで認可する。
  配送は既定で全アカウントへ fan-out（各アカウントの active サイドチャットへ1件ずつ）、
  account 指定時はそのアカウントのみ。alarm はアカウントごとに順次
  claim → deliver し、1アカウントの失敗・rejected が他を止めない。
- `src/store.ts`: 重複判定・claim・配信レートを destination（宛先）単位に是正。
  `events` の一意制約を `UNIQUE(source, key)` から
  `UNIQUE(destination, source, key)` へ、`event_groups` の主キーに destination を追加、
  `authorizations` に destination 列を追加。既存DBは起動時マイグレーションで
  テーブルを再構築し、既存行・destination を保持したまま移行する。
- `src/index.ts` / `src/mcp.ts`: ペアリング登録 API と MCP ツール
  （`create_browser_setup_link` / `begin_muse_pairing` /
  `send_test_notification` / `list_side_chats`）に account 引数を追加
  （省略時は主アカウント、テスト送信は省略時全アカウント）。

## 4. テスト追加

- `tests/multi-account.test.ts`: アカウント設定（ラベル・トークン・nodeId・上限なし）、
  同一イベントの複数宛先 fan-out、未知ラベルのガード。
- `tests/browser-setup-otp.test.ts`: `otp_sent` でワンタイムコード優先、
  confirm 後段失敗で error stage に固定。
- `tests/muse-device.test.ts`: `homelinkNodeId` が常にスキーマを満たすこと。

## 5. 検証（2026-12-14）

- 型チェック2種（`tsconfig.json` / `tsconfig.node.json`）通過。
- 上記新規テスト＋既存 Discord テスト通過。旧スキーマDBマイグレーションで
  既存行保持と同一 key の複数宛先投入を確認。
- Pixel 3a 実機: 5アカウント認可完了、side_chats 5件 active、
  5アカウント全員への fan-out テストが全件 `state=sent / outcome=sent`。
  サーバは localhost のみで待ち受け、無認証 MCP は 401。

## 既知の制約・未接続

- Discord 新着検知（`src/discord.ts` の `pollDiscord`）は既存機能として入っているが、
  実機では未有効化。`DISCORD_CHANNEL_ID` と `DISCORD_BOT_TOKEN` の両方を設定すると
  5分間隔ポーリング（1回最大10件、初回は最新位置から開始）で検知し、既定では
  全アカウントへ fan-out する。宛先を担当アカウントだけに絞る routing や、
  共有 bot 自身の投稿の除外は未実装。
- 公開 HTTPS 入口（外部 Webhook 受信・外部からの MCP/setup）は作っていない。
  必要な場合はトンネル等を別途用意する。
