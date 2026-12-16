<h1 align="center">MuseKnock</h1>
<p align="center"><strong>Webhook を Muse のサイドチャットへ届ける</strong></p>

<p align="center"><a href="README.md">English</a> · <strong>日本語</strong> · <a href="README.zh-CN.md">简体中文</a></p>

![Slack knocks on the door as X, LINE, and Telegram wait with envelopes. Muse opens the door.](assets/museknock-doorstep.webp)

MuseKnock（改造版）は、Android スマートフォン（Termux などの環境）で常駐させることを主眼に置いた、自分で動かす小さな Node.js サーバです。Node.js が動くミニPCや自宅サーバでも動かせます。特定機種専用ではありません。Discord と Bluesky をポーリングし、既存の Muse サイドチャットへ通知を届けます。公開入口なしの構成では Webhook を直接は受け取りません。Webhook は Discord のチャンネルへ投げ（Discord のチャンネル Webhook を使う）、MuseKnock がそのチャンネルをポーリングして拾い、サイドチャットへ通知します。直接の Webhook 受信も実装されていますが、自分の公開 HTTPS 入口を用意した場合のみ使えます（後述）。1つのインスタンスで複数の Muse アカウントを同時に扱えます。通知は各アカウントの選択中サイドチャットへ fan-out（全員へ1件ずつ）され、Discord チャンネルの投稿（Discord 経由で中継された Webhook を含む）は宛名で担当アカウントへ振り分けられます。投稿先は、Muse が発行する一時的な設定リンクからブラウザで選べます。

ホスト型のデプロイ先はなく、既定では公開入口もありません。サーバは `127.0.0.1:8787` のみで待ち受け、キューと暗号化した認証情報をローカルの SQLite ファイル（`node:sqlite`）に保存します。動かしている端末が起きていれば、メインのコンピュータを切っていても通知は届きます。

[クイックスタート](#クイックスタート) · [レシピ集](docs/recipes/README.ja.md) · [運用ガイド](docs/operations.ja.md) · [Muse初期設定ガイド（汎用）](docs/muse-initial-setup-generic.ja.md)

```mermaid
flowchart LR
    hooks["Slack · X · LINE · …"] -->|DiscordチャンネルへWebhook| feeds
    feeds["Discord · Bluesky"] -->|5分ごとにポーリング| inbox
    subgraph device["自分の常駐端末（Node.js）"]
        poll["ソース検知（5分間隔）"]
        setup["セットアップ・設定ページ"]
        inbox["通知キュー<br/>（SQLite ファイル）"]
    end
    poll -->|取得| feeds
    admin["Muse MCP コネクタ"] -->|リンク発行| setup
    browser["ブラウザ"] -->|端末認可と投稿先設定| setup
    setup -->|認証情報と投稿先を保存| inbox
    inbox -->|"Muse Link"| chat["既存の Muse サイドチャット<br/>（アカウントごとに1つ）"]
```

## できること・できないこと

できること:

- Webhook を Discord 経由で取り込む：送信元（Slack、LINE、Telegram、GitHub、X、汎用 Webhook など）を監視チャンネルの Discord チャンネル Webhook へ向けると、MuseKnock がそのチャンネルをポーリングして投稿を拾い、既存の Muse サイドチャットへ通知する。公開入口は不要（送信元が Discord 互換形式で投げられること、または変換する中継があることが前提）
- Webhook をインスタンスで直接受け取るのは、自分の公開 HTTPS 入口（Cloudflare Tunnel、Tailscale Funnel、その他のトンネル／リバースプロキシ）を用意した場合のみ。公開入口なしでは直接受信はできない
- Discord のテキストチャンネル1つと Bluesky（公開投稿／アカウント通知）をポーリングして通知する。公開入口は不要
- 1つのインスタンスで複数の Muse アカウントを同時に扱う（アカウント数の上限なし、アカウントごとのプロセス不要）
- Discord では先頭行の宛名で担当アカウントへ振り分ける（複数宛名可、「全員へ」明示で全員、宛名なしは統括のみ）
- 通知をローカル SQLite にキューし、重複排除・再試行・配送状態の確認を行う
- 認証情報を暗号化してローカルに保存し、既定では `127.0.0.1` のみで待ち受ける
- Androidスマホ側の構成は Play Store の Tailscale と Play Store の Termux だけでできている（root化やカスタムROMは不要。Tailscaleは端末へのSSHや管理アクセス用）
- 利用には Muse Gadget のAPIキー（SDKトークン）が必要（アカウントごとに1つ）
- Discord連携には Discord のBot（botトークン）が必要。監視チャンネルを読める権限をBotに与える
- 運用例：複数のMuseがDiscordのチャンネルで会話・連携し、MuseKnockがそのチャンネルの投稿を宛名で各担当へ通知する

できないこと:

- ホスト型サービスではない。常駐端末、電源、ネットワークは自分で用意・維持する必要がある。Webhook の直接受信や MCP 接続には、インスタンス自体は localhost のみで待ち受けるため、追加で自分のトンネル／リバースプロキシが必要
- Muse の新しいチャットを作ったり、メインの Muse チャットへ直接投稿したりはしない。届け先は既存のサイドチャット（アカウントごとに選択中1つ）
- Discord への投稿はしない（読み取り専用のポーリング）。監視できるのは設定した1チャンネルだけで、リアルタイムの Gateway 接続ではなくポーリング間隔分の遅延がある
- 既読メッセージの編集では再通知しない。初回ポーリング以前の履歴も再生しない
- 端末が停止・スリープ・圏外の間は通知を受け取れない。Android の省電力設定でプロセスが止められる場合があるため、常駐の維持は端末側の設定に依存する
- Muse 側の非公開認証 API や Gadget SDK の仕様変更には追随を保証しない。認可には各アカウントの SDK トークンとブラウザでの本人確認が必要


### Discord 以外のサービスは？（公開入口なしの場合）

「公開入口なし」とは、Pixel から外向きに接続するだけ（ポーリング、ロングポーリング、WebSocket、ストリーミング）で受け取る形です。サービス側がこちらへ POST してくる Webhook は、そのままでは受け取れません。

| サービス | 公開入口なしで可能か | 状態 |
|---|---|---|
| Discord（Bot ポーリング） | 可能 | **対応済み**（現行の検知方式） |
| Bluesky（公開投稿／アカウント通知のポーリング） | 可能 | **対応済み** |
| Telegram（Bot API `getUpdates` ロングポーリング） | 方式上可能（Webhook と排他。公開 URL 不要） | 未実装 |
| Slack（Socket Mode、WebSocket） | 方式上可能（公開 Request URL 不要。ただし Socket Mode アプリは Slack Marketplace に出せない） | 未実装 |
| GitHub（REST API ポーリング：notifications／issues／pulls 等） | 方式上可能（Webhook より遅延・API 消費増。Events API はリアルタイム用途向けでない） | 未実装 |
| Mastodon（Streaming API、WebSocket／SSE） | 方式上可能 | 未実装 |
| Matrix（`/sync` ロングポーリング） | 方式上可能 | 未実装 |
| X（Filtered Stream／Activity の永続ストリーム、または検索ポーリング） | 方式上可能だが有料 API 前提。Webhook 方式は公開 HTTPS URL が必須 | 未実装 |
| LINE（Messaging API） | **不可**。受信は Webhook 前提で、メッセージ取得のポーリング API がない。公開入口か、Discord 経由等の中継が必要。なお LINE Notify は 2025-03-31 で終了済み | 直接受信は公開入口ありの場合のみ実装済み |
| Slack／GitHub／Telegram 等の Webhook 直接受信、汎用 Bearer Webhook | **不可**（公開 HTTPS 入口が必須） | 公開入口ありの場合のみ実装済み |

つまり LINE のように Webhook 受信前提のサービスは、Discord のチャンネル Webhook へ投げて Discord 経由で拾うか、自分の公開入口を用意する必要があります。Telegram や Slack のように外向き接続の受け取り口を持つサービスは、実装すれば Discord Bot なしでも公開入口なしで使えます。


### 構成と前提（この改造版の実運用）

- Android スマートフォン側は、Play Store 版の Tailscale と Play Store 版の Termux だけで構成しています。root 化やカスタム ROM は不要で、Termux 上の Node.js で常駐させ、Tailscale 経由で到達します。
- Muse Gadget の API キー（SDK トークン）がアカウントごとに必要です。ブラウザでの認可とトークン更新に使います。
- Discord 検知には Discord の Bot が必要です。Bot トークンと監視チャンネル ID を設定し、Bot がそのチャンネルを読める権限を持ちます。
- 複数の Muse は Discord のチャンネルで会話・連携しています。共有 Bot アカウントから署名（`— Muse <名前>`）付きで投稿し、MuseKnock が先頭行の宛名と署名で担当アカウントへ振り分けます。MuseKnock 自体は Discord へ投稿しません。
- この構成で外部 Webhook はスマホではなく Discord へ投げます。送信元が Discord のチャンネル Webhook へ投稿し、スマホがそのチャンネルをポーリングして拾い、Muse のサイドチャットへ転送します。Cloudflare や Tailscale Funnel などの公開入口は使いません。

## クイックスタート

必要なものは、Node.js 22.12 以降（キューに組み込みの `node:sqlite` を使います。Node 26 実機で確認済み）、常駐させる端末、通知を受け取りたい Muse サイドチャット、そして Muse Gadget SDK トークンです。トークンは個人の非商用利用向けです。[SDK トークンの発行](https://gadgets.muse.ai/settings/sdk-tokens) · [SDK トークンの規約](https://gadgets.muse.ai/sdk-terms)

**1. インストールとビルド。**

```sh
git clone <your-fork-url> museknock
cd museknock
npm ci
npm run build        # src/ を dist/ へコンパイル（tsconfig.build.json）
```

**2. `.env` を設定する。** [`.env.example`](.env.example) を `.env` にコピーし、必須の3値を入れて権限を絞ります。管理トークンと暗号鍵は別々に生成し、どちらもパスワードマネージャに保管してください。`npm run setup` を使うと `MCP_ADMIN_TOKEN` と `CREDENTIAL_ENCRYPTION_KEY`（任意の `HOOK_TOKEN`、`MCP_TOKEN` も）を `.env` に生成できます。SDK トークンは自分で追記します。

| `.env` の値 | 内容 | 必要な期間 |
| --- | --- | --- |
| `MCP_ADMIN_TOKEN` | Muse の管理コネクタ用の長いランダムトークン | 保管 |
| `CREDENTIAL_ENCRYPTION_KEY` | 保存する認証情報を暗号化する別の32バイト鍵。64文字のランダムな16進数（0–9、a–f）を生成し、非公開でバックアップ | 保管。このインスタンスではずっと同じ値 |
| `MUSE_SDK_TOKEN` | [gadgets.muse.ai](https://gadgets.muse.ai/settings/sdk-tokens) の Gadget SDK トークン（主アカウント） | ブラウザ認可とその後のトークン更新 |

```sh
cp .env.example .env
chmod 600 .env
# .env を編集してから:
npm start            # node --env-file=.env dist/node-server.js
```

サーバが読むのはプロセスの環境変数だけです。`.env` は起動コマンドの Node の `--env-file` で読み込まれ、自動では読み込まれません。既定の待ち受けは `127.0.0.1:8787`（`HOST` / `PORT` で変更可）、データは `./museknock.db`（`MUSEKNOCK_DB` で変更可）に保存されます。端末のサービス管理（systemd、launchd、Termux services など）で常駐させ、端末の再起動後も立ち上がるようにしてください。`.env` の変更は再起動で反映されます。

**3. 外から届く経路を決める。** 初期状態では端末の外からは何も接続できません。Discord / Bluesky のポーリングと Muse への配送は、外部からの接続なしで動きます。次のいずれかには、到達可能な HTTPS の入口、つまり `127.0.0.1:8787` へ転送する自分のトンネルやリバースプロキシ（例: Tailscale Funnel、Cloudflare Tunnel、自分の管理する HTTPS リバースプロキシ）が必要です。

- Muse に管理コネクタを登録する（Muse は外から `<インスタンスURL>/mcp` へ接続します）
- ブラウザのセットアップ・設定リンクを開く（リンクは MCP 呼び出しが届いた origin から作られ、`Secure` クッキーを使います）
- Slack、LINE、GitHub など下記のサービスから Webhook を直接受ける（公開入口がない場合は、それらの Webhook を Discord チャンネルへ投げ、Discord ポーリングで拾う形にする）

以下では、その公開インスタンスURLを `https://museknock.example.com` と書きます。サーバは `.env` に `TRUST_PROXY=1` がある場合のみ `X-Forwarded-Proto` / `X-Forwarded-Host` から公開 origin を復元します。クライアント由来の forwarded ヘッダを除去する自分のトンネル／プロキシ経由のときだけ有効化し、そのプロキシがこれらを付けるようにしてください。既定では forwarded ヘッダは無視されます。TLS なしでポートを直接公開せず、管理トークンは秘密にしてください。`/mcp` に到達できても有効な Bearer トークンが必要で、無認証は `401` になります。

**4. Muse を接続する。** Muse の **Settings → Connectors** でカスタムコネクタを1つ追加します。URL は `https://museknock.example.com/mcp`、認証は Bearer を選び、トークン欄に `MCP_ADMIN_TOKEN` を入れます。[Muse コネクタガイド](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/)

**5. ブラウザでアカウントを認可する。** 通知を受け取りたいサイドチャットで、Muse に MuseKnock のブラウザセットアップリンクを依頼します。Muse はそのチャットのセッションIDを `create_browser_setup_link` の必須引数 `sessionId` として渡します。ID を取得できない場合はサイドチャットの URL を渡してください。使い捨てURLの有効期限は10分です。開いて Muse のメールアドレスか電話番号を入れ、案内に従います。Muse がワンタイムコードを送る場合はコード入力が優先されます（Google 連携アカウントには Muse パスワードが無い場合があります）。パスワード入力も代替として使えます。成功するとインスタンスが Gadget 認証情報を発行し、リフレッシュトークンを暗号化して保存し、そのチャットを投稿先として登録して、完了通知を送ります。チャットの自動登録に失敗した場合は手順6で登録します。

<details>
<summary>再認可の場合のみ: 主アカウントの保存済みペアリングをリセットする</summary>

主アカウントの保存済み Gadget ペアリングを消してセットアップをやり直す場合は、自分のインスタンスに対して次を実行します。プロンプトには Muse 管理コネクタと同じ `MCP_ADMIN_TOKEN` を入れてください。

```sh
printf 'MCP_ADMIN_TOKEN: '
read -rs MUSEKNOCK_ADMIN_TOKEN
printf '\n'
if [ -z "$MUSEKNOCK_ADMIN_TOKEN" ]; then
  printf 'Admin token is empty.\n' >&2
else
curl --fail-with-body --silent --show-error \
  -X POST 'https://museknock.example.com/v1/setup/reset' \
  -H "Authorization: Bearer ${MUSEKNOCK_ADMIN_TOKEN}"
fi
unset MUSEKNOCK_ADMIN_TOKEN
```

リセットに成功すると空の `204` が返り、リンクは発行されません。主アカウントの未送信通知は止まり、以前の投稿先は消えます。他のアカウントには影響しません。Muse に新しいセットアップリンクを依頼してください。認可後に `sessionId` で渡したチャットが登録されます。管理トークンを URL やチャットに書かないでください。

</details>

このブラウザフローは Muse の非公開認証 API を使います。Muse 側の変更や追加の本人確認で使えない場合は、[Bluetooth 認可手順](docs/operations.ja.md#初回の端末認証)を使ってください。インスタンスはパスワードと確認コードを HTTPS で Muse へ送り、保存しません。セットアップリンクは期限内なら誰でも使えるので、非公開にしてください。コード受理後に途中で失敗した場合は、同じコードを入れ直さず、新しいセットアップリンクを発行してください。

**6. チャットを登録してテストする。** Muse に設定リンクを依頼し、ブラウザで設定を変更します。

1. 「MuseKnock の設定を確認して」。`get_setup_status` がアカウント別の要約を含むローカル設定を確認します。配送の確認は下記のテスト投稿で行います。
2. 自動登録に失敗した場合は「MuseKnock の設定リンクを作って」と依頼します。リンクを開き、`YOUR-EXISTING-SESSION-ID` を `builds` として登録して選択します。使い捨てリンクで開くブラウザセッションの有効期限は10分です。MuseKnock は保存前に Muse でチャットの存在を確認します。リンクは非公開にしてください。[Gadget SDK のサイドチャット](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/README.md)
3. 「テスト通知を1件送って受信を確認して」。Muse が新しい UUID を `requestId` として `send_test_notification` を呼び、返ってきた受付IDで `get_delivery_status` を確認します。状態が `sent` なら選択中のチャットを見てください。同じテストの再試行では同じ request ID を使います。

**7. イベント送信元を接続する。** 公開入口がない場合、Webhook は Discord 経由です。監視する Discord チャンネルに Webhook を作り（チャンネル設定 → 連携サービス → ウェブフック）、送信元サービスをその Discord Webhook URL へ向けます。MuseKnock がチャンネルをポーリングして投稿を拾い、サイドチャットへ転送します。送信元が Discord 互換形式で投げられること、または変換する中継が必要です。Bluesky と Discord のポーリングは [Bluesky を接続する](#bluesky-を接続する)と [Discord を接続する](#discord-を接続する)を見てください。自分の公開 HTTPS 入口を運用する場合のみ、サービスからインスタンスへ直接 Webhook を投げられます（[サービスを直接接続する](#サービスを直接接続する)）。

汎用 Webhook には、まず別のランダムな `HOOK_TOKEN` を `.env` に追加して再起動します。読み取り専用 MCP コネクタには別の任意値 `MCP_TOKEN` を使います。役割ごとに違うトークンにしてください。

送信側では、インスタンスURLの `POST /v1/hooks/custom` に `Authorization: Bearer YOUR_HOOK_TOKEN` と `Content-Type: application/json` で送るよう設定します。`{"message":"Build finished"}` のような本文で受付IDが返ります。Muse に受付の確認を依頼してください。通知元の停止やイベント種別の絞り込みは、設定リンクのブラウザページで行います。

## 複数の Muse アカウント

1つのインスタンスが全アカウントを扱います。アカウント数の上限はなく、アカウントごとのポートやプロセスもありません。アカウントは `.env` のラベルで表します。

```ini
MUSE_ACCOUNTS=label1,label2,label3
MUSE_SDK_TOKEN=<主アカウントのトークン>
MUSE_SDK_TOKEN_LABEL2=<2つ目のアカウントのトークン>
MUSE_SDK_TOKEN_LABEL3=<3つ目のアカウントのトークン>
```

先頭のラベルが主アカウントで `MUSE_SDK_TOKEN` を使い、追加分は `MUSE_SDK_TOKEN_<LABEL>`（ラベルを大文字化し、`-` は `_` に置換）を使います。ラベルは小文字で始まり、小文字・数字・`_`・`-` を使えます（最大32文字）。`MUSE_ACCOUNTS` がなければ、単一アカウントのラベルは `default` です。

アカウント追加は、`MUSE_ACCOUNTS` にラベルを足し、その SDK トークンを追加してインスタンスを再起動し、そのアカウントの投稿先サイドチャットで `account` に新しいラベルを指定したブラウザセットアップリンクを Muse に依頼するだけです。既存のペアリングと投稿先は保持され、追加が他を置き換えることはありません。1アカウントの再認可も他に影響しません。

配送は既定で fan-out します。受理した通知は設定済みアカウントごとに、そのアカウントの選択中サイドチャットへ1件ずつキューされ、1アカウントの失敗や拒否が他を止めることはありません。`account` 引数を持つ MCP ツール（`create_browser_setup_link`、`begin_muse_pairing`、`list_side_chats`）はそのアカウントを対象にします。`send_test_notification` は `account` 省略時に全アカウント、`account` 指定時にそのアカウントだけをテストします。ブラウザ設定ページが扱うのは主アカウントのチャットと共有の通知元ルールです。追加アカウントの投稿先はブラウザセットアップで登録されたチャットです。

## サービスを直接接続する

この節は、公開 HTTPS 入口（自分の Cloudflare Tunnel、Tailscale Funnel、その他のトンネル／リバースプロキシ）がある構成専用です。公開入口がなければインスタンスは Webhook を直接受け取れません。その場合は上記手順7のとおり、Discord のチャンネル Webhook へ投げてください。

サービスの値を `.env` に追加してインスタンスを再起動し、下記のパスを公開 HTTPS インスタンスURLに登録します。各エンドポイントはサービス自身の認証を使います。`HOOK_TOKEN` は `/v1/hooks/custom` 専用にしてください。

| サービス | `.env` の値 | URL の登録と配送確認 |
| --- | --- | --- |
| Slack Events API | **Basic Information → App Credentials** の `SLACK_SIGNING_SECRET` | **Event Subscriptions** を有効にし、Request URL に `/v1/hooks/slack` を入れて **Verified** を待ちます。`app_mention` などの bot イベントを購読し、必要なスコープを承認してアプリをインストール（再インストール）します。チャンネルに招待してメンションしてください。長いメッセージは、取得できる場合はチャンネルとメッセージのタイムスタンプ付きで抜粋が届きます。Slack の削除通知でキュー済み本文を取り消すには、関連するメッセージイベントも購読します。リアクションには対象チャンネルとタイムスタンプが含まれます。[Slack request URLs](https://docs.slack.dev/apis/events-api/using-http-request-urls/) |
| LINE Messaging API | チャンネルの **Basic settings** の `LINE_CHANNEL_SECRET` | **Messaging API** で Webhook URL に `/v1/hooks/line` を設定し、**Verify** を押して **Use webhook** を有効にします。失敗時の再送には **Webhook redelivery** を有効にします。公式アカウントにメッセージを送ってください。署名付き検証リクエストはイベントが空で、通知は作られません。配送開始前に LINE がメッセージを取り消すと、インスタンスはキュー済み本文を削除します。取り消しは7日間記憶され、元のメッセージより先に届いた取り消しも含みます。[LINE webhook verification](https://developers.line.biz/en/docs/messaging-api/verify-webhook-url/) |
| Twilio 着信 SMS/MMS | 番号を所有するアカウントの主 Auth Token である `TWILIO_AUTH_TOKEN` | **Active Numbers** で番号のメッセージ設定を開きます。**A message comes in → Webhook → HTTP POST** に `/v1/hooks/twilio` で終わる正確な公開URLを設定して保存し、その番号へ SMS を送ってください。インスタンスは空の TwiML を返すので、送信者への自動返信はありません。[Twilio incoming messages](https://www.twilio.com/docs/messaging/guides/webhook-request) |
| WeCom（企业微信）社内アプリ | **My Enterprise** の `WECOM_CORP_ID` と、アプリコールバックの `WECOM_TOKEN`、`WECOM_ENCODING_AES_KEY` | **应用管理 → 自建 → 接收消息 → 设置 API 接收** で `/v1/hooks/wecom` と対応する Token、EncodingAESKey を入れます。コンソールが組織登録ドメインを要求する場合は、トンネルやプロキシに一致するドメインを使ってください。保存して暗号化 URL チャレンジを検証し、アプリへメッセージを送ってください。[WeCom callbacks](https://developer.work.weixin.qq.com/document/path/90930) |

**Telegram Bot API。** @BotFather で bot を作ります。英字・数字・アンダースコア・ハイフン（1〜256文字）の別のランダムなシークレットを生成し、`.env` の `TELEGRAM_WEBHOOK_SECRET` に保存して再起動します。HTTPS クライアントで下記の値を使って `setWebhook` を呼びます。シェル例では `BOT_TOKEN` に BotFather のトークン、`INSTANCE_URL` に末尾スラッシュなしの公開インスタンス origin を入れてください。bot トークンが必要なのは Telegram を呼ぶときだけです。URL の登録はこの bot の現在の Webhook を置き換えます。[Telegram webhook setup](https://core.telegram.org/bots/api#setwebhook)

```sh
curl --fail-with-body -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${INSTANCE_URL}/v1/hooks/telegram" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message","edited_message","channel_post","edited_channel_post"]'
curl --fail-with-body "https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo"
```

`getWebhookInfo` が自分の URL を返すことを確認し、bot とのプライベートチャットでメッセージを送ってください。MuseKnock はメッセージ、チャンネル投稿とその編集を、テキストやキャプションがあれば含めて転送します。選択中の Muse チャットで配送を確認してください。bot にメッセージを送れる人は誰でも通知を発生させられます。

### GitHub のリポジトリイベント

1. ランダムなシークレットを生成し、`.env` の `GITHUB_WEBHOOK_SECRET` に保存して再起動します。リポジトリの **Settings → Webhooks → Add webhook** を開き、Payload URL に `https://museknock.example.com/v1/hooks/github`、Content type に `application/json`、Secret に同じ値を設定し、SSL 検証は有効にします。
2. **Let me select individual events** で `push`、`issues`、`pull_request`、`release`、`workflow_run` から選び、フックを有効にします。インスタンスは GitHub の SHA-256 署名を検証し、初回の `ping` は Muse へ投稿せずに応答します。選択したイベントを発生させて、要約がチャットに届くことを確認してください。[Create a repository webhook](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks)
3. イベントが届かない場合は **Recent Deliveries** を確認してください。GitHub は失敗を自動再送しません。インスタンスは1リクエスト最大512 KiB、通知元ごとに1分あたり新規10イベントまで受け付けます。`429` の後は1分待って **Redeliver** を押してください。同じ本文の再送は7日以内に1回だけ数えます。[Failed webhook deliveries](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/handling-failed-webhook-deliveries)

### X の公開投稿

iPhone に既に届いている X 通知を転送したい場合は、[iOS ショートカットのレシピ](docs/recipes/x-notifications.ja.md)を見てください。

X Activity API にアクセスできる承認済みの X 開発者アプリを使います。OAuth 2.0 の **client secret** を `.env` の `X_OAUTH2_CLIENT_SECRET` に保存して再起動します。インスタンスは登録チャレンジ（CRC）と署名付き配送の検証にこのシークレットを使います。X は削除を含む配送された Post イベントごとに課金します。[X Activity API](https://docs.x.com/x-api/activity/introduction)

次の2つの X API 呼び出しには app-only Bearer Token を使います。JSON を `Authorization: Bearer YOUR_APP_BEARER_TOKEN` と `Content-Type: application/json` で送ります。

1. `POST https://api.x.com/2/webhooks` に `{"url":"https://museknock.example.com/v1/hooks/x"}` を送ります。X が URL を検証したら、応答から Webhook ID を控えます。[Webhook registration](https://docs.x.com/x-api/webhooks/quickstart)
2. `POST https://api.x.com/2/activity/subscriptions` に `{"event_type":"post.create","filter":{"user_id":"NUMERIC_X_USER_ID"},"webhook_id":"WEBHOOK_ID"}` を送ります。削除も受ける場合は `post.delete` の購読をもう1つ作ります。[Activity subscriptions](https://docs.x.com/x-api/activity/quickstart)

購読した公開アカウントで投稿して配送を確認してください。MuseKnock は新規投稿の Post ID、URL、最大4,000文字の本文を転送します。MCP フィルタでは `post_create` と `post_delete` を使います。同じ X イベントIDの再送は7日以内に1回だけ数えます。元の投稿がキューにある間に削除を受けると、キュー済み本文を破棄します。削除が投稿より先に届いた場合も7日間記憶します。

## Bluesky を接続する

Muse チャットを選択した後、下記のどちらかまたは両方を `.env` で有効にして再起動します。インスタンスは公式 API を5分ごとに読みます。公開入口は不要です。

| 受け取るもの | `.env` 設定 | Muse での通知元 |
| --- | --- | --- |
| 1アカウントの新しい公開投稿と返信 | `BLUESKY_DID` にその DID を設定します。調べるには[プロフィール検索](https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app)の `bsky.app` を対象アカウントのハンドルに置き換え、`did` をコピーします。ログインは不要です。 | `bluesky` |
| 自分の Bluesky ホストアカウントへの通知（メンション、いいね、フォローなど） | `BLUESKY_IDENTIFIER` に自分のハンドルを設定します。ダイレクトメッセージ権限を無効にした専用アプリパスワードを生成し、`BLUESKY_APP_PASSWORD` に保存します。[Bluesky app passwords](https://bsky.app/settings/app-passwords) | `bluesky-notifications` |

各アカウントの初回ポーリング成功時に開始位置が決まります。配送をテストするには、そのポーリングを待ってから新しい投稿をするか、誰かにメンションしてもらい、次のポーリング後に選択中のサイドチャットを確認してください。各通知元は1回に最大10件を読み、滞留分は次回以降に続きを読みます。通知を読んでも既読状態は変わりません。[Author feed](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/feed/getAuthorFeed.json) · [Account notifications](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/notification/listNotifications.json)

## Discord を接続する

インスタンスは Discord サーバのテキストチャンネル1つを5分ごとに確認します。初回確認成功時は最新メッセージから開始するので、既存履歴は再生されません。以降は1回に最大10件の新規メッセージを古い順に読みます。通常メッセージと返信は、投稿者、本文の先頭2,000文字、添付ファイル名・サイズ・メディア種別とともに Muse に届きます。転送メッセージでは元の本文と添付メタデータも含まれます。公開入口は不要です。振り分けは宛名で行います。先頭行の名前（複数宛名可。例: `Shot、Sora、`、`SnowとSoraへ`）の担当だけに通知し、`Muse Snow` / `Muse Shot` はその担当だけ、単独の `Muse` のときだけ統括へ通知します。共有 bot の投稿は末尾の署名行（`— Muse <名前>`、統括は `— Muse`）が必須で、送信者自身には通知されません。署名なしの共有 bot 投稿は統括へ fallback します。投稿は各 Muse の connector 経由で MuseKnock の外で行われるため、投稿 message ID の記録による自己除外は併用できず、署名が必須です。人間の宛名なし投稿は統括のみへ届きます（全アカウントへの fan-out はしません）。複数担当へ届けたい場合は先頭行に宛名を書くか、全員宛てを明示してください。既読メッセージの編集では再通知しません。

1. Discord Developer Portal でアプリケーションを作ります。**Bot** を開き、**Message Content Intent** を有効にして bot トークンをコピーします。認証済みアプリではこの intent に承認が必要です。トークンを `.env` の `DISCORD_BOT_TOKEN` に保存します。[Discord message content access](https://docs.discord.com/developers/events/gateway#message-content-intent)
2. **Installation** で `bot` スコープの **Guild Install** を設定します。インストールリンクを開いて bot をサーバに追加し、選んだチャンネルの権限で bot に **View Channel** と **Read Message History** を与えます。そこで bot が読むメッセージの投稿者は誰でも、選択中の Muse チャットへ通知を発生させられます。[Discord installation guide](https://docs.discord.com/developers/resources/application#installation-context) · [Channel history permissions](https://docs.discord.com/developers/resources/message#get-channel-messages)
3. Discord で **User Settings → Advanced → Developer Mode** を有効にします。チャンネルを右クリックして **Copy Channel ID** を選び、コピーした ID を `.env` の `DISCORD_CHANNEL_ID` に設定します（両方の値が必要です）。任意で、自分の Discord author ID を `DISCORD_HUMAN_AUTHOR_IDS`（信頼する人間が複数ならカンマ区切り）、ポーリング間隔を `DISCORD_POLL_INTERVAL_SECONDS`（既定300）に設定できます。インスタンスを再起動し、初回ポーリングを待ってください。メッセージを送り、次回実行後に Muse を確認します。MCP の通知元は `discord`、イベント種別は `message` です。チャンネルIDを変えると新しい開始位置になります。

## 配信サーキットブレーカー（任意）

すべての Webhook、ポーリング、MCP テスト送信を通じた自動投稿に上限を設けるには、`.env` の `CIRCUIT_BREAKER` に JSON 値を設定して再起動します。例:

```ini
CIRCUIT_BREAKER={"enabled":true,"maxAttempts":100,"maxAttemptsPerSource":50,"suppressReturns":true}
```

- `maxAttemptsPerSource` は、リセット間に1つの通知元が使える試行回数の上限です。既定は `maxAttempts` の半分（切り捨て、最小1）です。例では Discord が50回目の試行を始めると、インスタンスは未送信と新規の Discord 通知を抑制します。他の通知元は残りの全体予算を使えます。他の通知元に容量を残すには全体上限より小さい正の整数を選びます。等しい上限では1つの通知元が予算全体を使えます。
- `maxAttempts` は全通知元を通じた試行回数の上限です（既定100）。再試行を含む各試行が両方の上限に数えられます。全体の最後の試行が始まると、インスタンスは全通知元の未送信と新規の通知を抑制します。どちらの上限の変更も次回リセット時に反映されます。
- `suppressReturns` 有効時（既定）、中継側は `/v1/hooks/custom` の `X-MuseKnock-Parent` ヘッダーに元の MuseKnock 受付IDを渡せます。認識された戻りは試行を消費せずに抑制されます。ヘッダーを付けない通知元は全体予算を共有します。
- 値を省略するか `{"enabled":false}` にするとミドルウェアを外せます。再度付けると保存済み予算から再開します。設定が不正な場合は配送とポーリングを止め、キュー済み通知を保持し、修正されるまで着信通知に HTTP 503 を返します。読み取り専用 MCP ツール `get_delivery_breaker` で全体予算の残り（`remaining`）と通知元ごとの使用試行数（`sourceAttempts`）を読めます。

どちらかの上限に達したら、予算をリセットする前にループの原因を直してください。`.env` の任意値 `MCP_RECOVERY_TOKEN` で `/mcp` に接続する、運用者管理の別 MCP クライアントを使います。別のトークンを生成し、Muse の外に保管してください。`get_delivery_breaker` で現在の generation を読み、その数値を `expectedGeneration` として `rearm_delivery_breaker` を呼びます。回復は、実行中の試行が終わった後に全体予算と全通知元の予算をリセットします。抑制済み通知は抑制されたままです。

## 投稿先を切り替える

管理コネクタに設定リンクの作成を依頼します。開いて別の名前とセッションIDを登録し、そのチャットを選択中の投稿先にします。投稿先がまだなければ、最初の登録が選択中になります。切り替えは新規に受理する通知に影響します。キュー済み配送と再試行は、受理時の投稿先を保持します。設定ページが扱うのは主アカウントです。追加アカウントの投稿先は、そのブラウザセットアップで登録されたチャットです。

`MCP_TOKEN` で設定したコネクタは、登録済みチャットの一覧と受付の確認ができます。管理コネクタは一時的な設定リンクを発行でき、設定変更はブラウザページで行います。日常運用、Webhook 形式、トラブルシューティングは[運用ガイド](docs/operations.ja.md)を見てください。

## 経緯

旧版の MuseKnock は Cloudflare Workers 上で Durable Object のキューを使って動いていました。このフォークはもうそうではありません。Worker のエントリポイントは削除され、保存先はローカル SQLite ファイル、サーバは通常の Node.js プロセスです（変更記録は `docs/node-multi-account-2026-12-14.ja.md`）。`wrangler.jsonc` は廃止案内のスタブとしてのみ残っています。このコードベースに旧デプロイ手順を使わないでください。
