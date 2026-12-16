<h1 align="center">MuseKnock</h1>
<p align="center"><strong>把 Webhook 送进你的 Muse 侧边对话</strong></p>

<p align="center"><a href="README.md">English</a> · <a href="README.ja.md">日本語</a> · <strong>简体中文</strong></p>

![Slack knocks on the door as X, LINE, and Telegram wait with envelopes. Muse opens the door.](assets/museknock-doorstep.webp)

MuseKnock（此改造版）是一个由你自己运行的小型 Node.js 服务器，主要面向常开的 Android 手机（例如在 Termux 环境中）；也能在装有 Node.js 的迷你电脑或家庭服务器上运行，并不限定于某一机型。它轮询 Discord 和 Bluesky，并把通知投递到已有的 Muse 侧边对话。在没有公开入口的构成下，它并不直接接收 Webhook：把 Webhook 投到 Discord 频道（使用 Discord 频道 Webhook），MuseKnock 轮询该频道拾取帖子，再通知到侧边对话。直接接收 Webhook 也有实现，但仅当你自备公开 HTTPS 入口时才能使用（见下文）。一个实例可以同时服务多个 Muse 账号：通知 fan-out 到各账号所选的侧边对话，Discord 频道帖子（包括经 Discord 中继的 Webhook）则按首行收件人路由到对应账号。Muse 会签发临时设置链接，你可以在浏览器中选择每个目标对话。

它没有托管部署，默认也没有公开入口。服务器只监听 `127.0.0.1:8787`，队列和加密后的凭据保存在本地 SQLite 文件（`node:sqlite`）中。只要运行它的设备保持开机，即使你的主力电脑关机，通知也能送达。

[快速开始](#快速开始) · [使用案例](docs/recipes/README.zh-CN.md) · [运维指南](docs/operations.zh-CN.md) · [Muse 初始设置指南（日文）](docs/muse-initial-setup-generic.ja.md)

```mermaid
flowchart LR
    hooks["Slack · X · LINE · …"] -->|Webhook 投到 Discord 频道| feeds
    feeds["Discord · Bluesky"] -->|每 5 分钟轮询| inbox
    subgraph device["你的常开设备（Node.js）"]
        poll["来源轮询（每 5 分钟）"]
        setup["设置与配置页面"]
        inbox["通知队列<br/>（SQLite 文件）"]
    end
    poll -->|拉取| feeds
    admin["Muse MCP 连接器"] -->|签发链接| setup
    browser["浏览器"] -->|授权设备并设置目标| setup
    setup -->|保存凭据和目标| inbox
    inbox -->|"Muse Link"| chat["已有的 Muse 侧边对话<br/>（每个账号一个）"]
```


### 此改造版的实际运行方式

- Android 手机端只由 Play Store 版的 Tailscale 和 Play Store 版的 Termux 构成：无需 root，也无需自定义 ROM。Node.js 在 Termux 中常驻运行，并通过 Tailscale 访问。
- 每个账号都需要 Muse Gadget API 密钥（SDK 令牌），用于浏览器授权和令牌刷新。
- Discord 检测需要一个 Discord Bot：配置其 Bot 令牌和要监视的频道 ID，且该 Bot 需有读取该频道的权限。
- 多个 Muse 在 Discord 频道中对话与协作，通过共享 Bot 账号带签名（`— Muse <name>`）发帖；MuseKnock 按首行收件人和签名路由。MuseKnock 本身不向 Discord 发帖。
- 在此构成下，外部 Webhook 是投到 Discord，而不是投到手机：发送方投到 Discord 频道 Webhook，手机轮询该频道拾取，MuseKnock 再转发到 Muse 侧边对话。不使用 Cloudflare、Tailscale Funnel 等公开入口。

## 能做什么、不能做什么

能做：

- 经 Discord 引入 Webhook：把发送方（Slack、LINE、Telegram、GitHub、X、通用 Webhook 等）指向被监控频道的 Discord 频道 Webhook，MuseKnock 轮询该频道拾取帖子，并通知到已有的 Muse 侧边对话——无需公开入口，前提是发送方能以 Discord 兼容格式投递（或有中继做转换）
- 仅当你自备公开 HTTPS 入口（Cloudflare Tunnel、Tailscale Funnel 或其他隧道／反向代理）时，实例才能直接接收 Webhook；没有公开入口则无法直接接收
- 轮询一个 Discord 文本频道和 Bluesky（公开帖子／账号通知）并通知，无需公开入口
- 一个实例同时服务多个 Muse 账号（数量无上限，无需每账号一个进程）
- Discord 按首行收件人路由（可多个；明确写给所有人时才发给所有人；无收件人时只发协调者）
- 在本地 SQLite 中排队通知，做去重、重试和投递状态确认
- 凭据加密保存在本地，默认只监听 `127.0.0.1`
- Android 手机侧的构成仅为 Play Store 的 Tailscale 和 Play Store 的 Termux（无需 root 或刷机；Tailscale 用于 SSH／管理访问）
- 需要 Muse Gadget 的 API 密钥（SDK 令牌），每账号一个
- Discord 集成需要一个 Discord Bot（bot 令牌），并赋予其读取被监控频道的权限
- 运用示例：多个 Muse 在 Discord 频道中对话协作，MuseKnock 按收件人把该频道的帖子通知给各担当

不能做：

- 不是托管服务：常开设备、电源、网络需自行准备和维护；直接接收 Webhook 和 MCP 连接还需要你自己的隧道或反向代理，因为实例本身只监听 localhost
- 不会新建 Muse 对话，也不会直接发到 Muse 主对话；目标是已有的侧边对话（每账号所选的一个）
- 不向 Discord 发帖（只读轮询）；只能监控配置的一个频道，且是轮询而非实时 Gateway 连接，会有轮询间隔的延迟
- 已见消息的编辑不会再次通知；首次轮询之前的历史也不会重播
- 设备关机、休眠或离线期间收不到通知；Android 省电可能杀掉进程，常驻取决于设备设置
- 不保证跟随 Muse 非公开认证 API 或 Gadget SDK 的规格变更；授权需要各账号的 SDK 令牌和浏览器本人确认

### Discord 以外的服务呢？（没有公开入口时）

「没有公开入口」是指只通过手机向外发起的连接接收（轮询、长轮询、WebSocket、流式连接）。服务方主动 POST 过来的 Webhook 无法直接接收。

| 服务 | 无公开入口是否可行 | 状态 |
|---|---|---|
| Discord（Bot 轮询） | 可行 | **已实现**（当前检测方式） |
| Bluesky（轮询公开帖子／账号通知） | 可行 | **已实现** |
| Telegram（Bot API `getUpdates` 长轮询） | 原理上可行（与 Webhook 互斥；无需公开 URL） | 未实现 |
| Slack（Socket Mode，WebSocket） | 原理上可行（无需公开 Request URL；Socket Mode 应用不能上架 Slack Marketplace） | 未实现 |
| GitHub（REST API 轮询：notifications／issues／pulls 等） | 原理上可行（比 Webhook 延迟更高、API 消耗更多；Events API 并非为实时用途设计） | 未实现 |
| Mastodon（Streaming API，WebSocket／SSE） | 原理上可行 | 未实现 |
| Matrix（`/sync` 长轮询） | 原理上可行 | 未实现 |
| X（Filtered Stream／Activity 持久流，或搜索轮询） | 原理上可行，但需付费 API；Webhook 形式必须有公开 HTTPS URL | 未实现 |
| LINE（Messaging API） | **不可**。接收以 Webhook 为前提，没有获取消息的轮询 API。需要公开入口，或经 Discord 等中继。LINE Notify 已于 2025-03-31 终止 | 直接接收仅在有公开入口时已实现 |
| Slack／GitHub／Telegram 等的 Webhook 直接接收、通用 Bearer Webhook | **不可**（必须有公开 HTTPS 入口） | 仅在有公开入口时已实现 |

也就是说，像 LINE 这样以 Webhook 接收为前提的服务，要么投到 Discord 频道 Webhook 经 Discord 拾取，要么自备公开入口。而 Telegram、Slack 这类有向外连接接收方式的服务，实现后不用 Discord Bot、不用公开入口也能用。


## 快速开始

你需要 Node.js 22.12 或更高版本（队列使用内置的 `node:sqlite`；已在 Node 26 实机验证）、一台常开设备、希望接收通知的 Muse 侧边对话，以及你的 Muse Gadget SDK 令牌。该令牌仅供个人非商业使用。[签发 SDK 令牌](https://gadgets.muse.ai/settings/sdk-tokens) · [SDK 令牌条款](https://gadgets.muse.ai/sdk-terms)

**1. 安装并构建。**

```sh
git clone <your-fork-url> museknock
cd museknock
npm ci
npm run build        # 将 src/ 编译到 dist/（tsconfig.build.json）
```

**2. 配置 `.env`。** 把 [`.env.example`](.env.example) 复制为 `.env`，填入三个必填值，并收紧权限。管理令牌和加密密钥要分别生成，并都保存在密码管理器中。运行 `npm run setup` 可以把 `MCP_ADMIN_TOKEN` 和 `CREDENTIAL_ENCRYPTION_KEY`（以及可选的 `HOOK_TOKEN`、`MCP_TOKEN`）生成到 `.env`；SDK 令牌需自行填入。

| `.env` 值 | 说明 | 需要保留多久 |
| --- | --- | --- |
| `MCP_ADMIN_TOKEN` | Muse 管理连接器使用的长随机令牌 | 保留 |
| `CREDENTIAL_ENCRYPTION_KEY` | 另一个 32 字节密钥，用于加密保存的凭据：64 个随机十六进制字符（0–9、a–f），私下备份 | 保留；本实例永远复用同一值 |
| `MUSE_SDK_TOKEN` | 来自 [gadgets.muse.ai](https://gadgets.muse.ai/settings/sdk-tokens) 的 Gadget SDK 令牌（主账号） | 浏览器授权及之后的令牌刷新 |

```sh
cp .env.example .env
chmod 600 .env
# 编辑 .env 后：
npm start            # node --env-file=.env dist/node-server.js
```

服务器只读取进程环境变量；`.env` 由启动命令中 Node 的 `--env-file` 加载，不会自动加载。默认监听 `127.0.0.1:8787`（可用 `HOST` / `PORT` 修改），数据保存在 `./museknock.db`（可用 `MUSEKNOCK_DB` 修改）。请用设备的服务管理器（systemd、launchd、Termux services 等）常驻运行，使其随设备重启而启动。修改 `.env` 后重启生效。

**3. 决定外部如何访问。** 初始状态下设备外部无法连接：Discord/Bluesky 轮询和向 Muse 投递都不需要入站访问。以下任一用途都需要一个可达的 HTTPS 入口，也就是把流量转发到 `127.0.0.1:8787` 的你自己的隧道或反向代理（例如 Tailscale Funnel、Cloudflare Tunnel，或你管理的任意 HTTPS 反向代理）：

- 在 Muse 中注册管理连接器（Muse 从外部连接 `<实例地址>/mcp`），
- 打开浏览器设置/配置链接（链接根据 MCP 调用到达的 origin 生成，并使用 `Secure` cookie），
- 直接接收 Slack、LINE、GitHub 等下述服务的 Webhook（没有公开入口时，把这些 Webhook 投到 Discord 频道，由 Discord 轮询拾取）。

下文用 `https://museknock.example.com` 表示这个公开实例地址。仅当 `.env` 中设置了 `TRUST_PROXY=1` 时，服务器才会从 `X-Forwarded-Proto` / `X-Forwarded-Host` 恢复公开 origin；只应在你自己的、会剥离客户端伪造 forwarded 头的隧道或代理之后启用，并确保它会设置这两个头。默认忽略 forwarded 头。不要在没有 TLS 的情况下直接公开端口，并妥善保管管理令牌：即使能到达 `/mcp`，也需要有效的 Bearer 令牌，未授权请求会得到 `401`。

**4. 连接 Muse。** 在 Muse 的 **Settings → Connectors** 中添加一个自定义连接器。地址填 `https://museknock.example.com/mcp`，选择 Bearer 认证，在令牌栏填入 `MCP_ADMIN_TOKEN`。[Muse 连接器指南](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/)

**5. 在浏览器中授权账号。** 在希望接收通知的侧边对话中，请 Muse 生成 MuseKnock 浏览器设置链接。Muse 会把该对话的会话 ID 作为必填参数 `sessionId` 传给 `create_browser_setup_link`。如果 Muse 拿不到 ID，请提供侧边对话的 URL。一次性 URL 有效期为十分钟。打开它，输入 Muse 邮箱或手机号并按提示操作：当 Muse 发送一次性验证码时优先使用验证码（通过 Google 登录的账号可能没有 Muse 密码），也可以改用密码。成功后，实例会签发 Gadget 凭据、加密保存刷新令牌、把该对话注册为目标，并发送一条完成通知。如果自动注册对话失败，请在第 6 步手动注册。

<details>
<summary>仅重新授权时：重置主账号保存的配对</summary>

要清除主账号保存的 Gadget 配对并重新设置，请对你的实例运行以下命令。提示时输入 Muse 管理连接器使用的同一个 `MCP_ADMIN_TOKEN`：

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

重置成功返回空的 `204`，不签发链接。主账号的待发通知会停止，之前的目标会被清除；其他账号不受影响。请 Muse 生成新的设置链接；授权后会注册 `sessionId` 传入的对话。不要把管理令牌写进 URL 或聊天。

</details>

此浏览器流程使用 Muse 的私有认证 API。如果 Muse 修改了它或要求额外账号检查，请使用 [Bluetooth 授权流程](docs/operations.zh-CN.md#首次授权设备)。实例通过 HTTPS 把密码和验证码发送给 Muse，不会保存。设置链接在有效期内任何人都能使用，请保密。如果验证码已被接受后流程中途失败，请重新索取设置链接，不要重复输入同一验证码。

**6. 注册对话并测试。** 请 Muse 生成设置链接，然后在浏览器中修改配置。

1. “检查我的 MuseKnock 配置。”`get_setup_status` 会检查本地设置，包括每个账号的摘要。投递情况用下面的测试消息确认。
2. 如果自动注册失败，请 Muse “创建 MuseKnock 设置链接”。打开链接，把 `YOUR-EXISTING-SESSION-ID` 注册为 `builds` 并选中。一次性链接打开的浏览器会话十分钟后过期。MuseKnock 保存前会向 Muse 验证该对话存在。请保密链接。[Gadget SDK 侧边对话](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/README.md)
3. “发送一条测试通知并检查回执。”Muse 用新的 UUID 作为 `requestId` 调用 `send_test_notification`，再用返回的回执 ID 调用 `get_delivery_status`。状态为 `sent` 时查看所选对话。重试同一测试时复用同一 request ID。

**7. 连接事件来源。** 没有公开入口时，Webhook 经 Discord 引入：为被监控的 Discord 频道创建 Webhook（频道设置 → 集成 → Webhooks），把发送服务指向该 Discord Webhook URL；MuseKnock 轮询频道拾取帖子并转发到侧边对话。这要求发送方能以 Discord 兼容格式投递，或有中继做转换。Bluesky 和 Discord 轮询见[连接 Bluesky](#连接-bluesky)与[连接 Discord](#连接-discord)。只有当你运行自己的公开 HTTPS 入口时，服务才能把 Webhook 直接投到实例——见[直接连接服务](#直接连接服务)。

使用通用 Webhook 前，先在 `.env` 中添加另一个随机 `HOOK_TOKEN` 并重启。只读 MCP 连接器使用另一个可选值 `MCP_TOKEN`。每个角色使用不同的令牌。

在发送服务中配置向实例地址发送 `POST /v1/hooks/custom`，带 `Authorization: Bearer YOUR_HOOK_TOKEN` 和 `Content-Type: application/json`。`{"message":"Build finished"}` 这样的正文会返回回执 ID。请 Muse 检查回执。要暂停来源或筛选事件类型，请索取设置链接并使用浏览器页面。

## 多个 Muse 账号

一个实例服务所有账号；没有固定上限，也没有每个账号单独的端口或进程。账号是 `.env` 中的标签：

```ini
MUSE_ACCOUNTS=label1,label2,label3
MUSE_SDK_TOKEN=<主账号令牌>
MUSE_SDK_TOKEN_LABEL2=<第二个账号令牌>
MUSE_SDK_TOKEN_LABEL3=<第三个账号令牌>
```

第一个标签是主账号，使用 `MUSE_SDK_TOKEN`；每个附加账号使用 `MUSE_SDK_TOKEN_<LABEL>`（标签大写，`-` 换成 `_`）。标签以小写字母开头，可包含小写字母、数字、`_` 和 `-`（最长 32 个字符）。未设置 `MUSE_ACCOUNTS` 时，单个账号的标签为 `default`。

添加账号的方法：把标签追加到 `MUSE_ACCOUNTS`，加入其 SDK 令牌，重启实例，然后在该账号的目标侧边对话中请 Muse 生成 `account` 为新标签的浏览器设置链接。已有配对和目标都会保留；添加账号不会替换其他账号。重新授权单个账号也不影响其他账号。

投递默认 fan-out：每条被接受的通知会按已配置账号各排队一份，发送到各账号当前选中的侧边对话；单个账号失败或被拒不会阻止其他账号。接受 `account` 参数的 MCP 工具（`create_browser_setup_link`、`begin_muse_pairing`、`list_side_chats`）作用于该账号；`send_test_notification` 省略 `account` 时测试所有账号，指定时只测试该账号。浏览器设置页面管理主账号的对话和共享的来源规则；附加账号的目标是其浏览器设置时注册的对话。

## 直接连接服务

本节仅适用于有公开 HTTPS 入口的构成（你自己的 Cloudflare Tunnel、Tailscale Funnel 或其他隧道／反向代理）。没有公开入口，实例无法直接接收 Webhook——请按上面第 7 步投到 Discord 频道 Webhook。

把服务的值加入 `.env`，重启实例，并把下面的路径注册到你的公开 HTTPS 实例地址。每个端点使用服务自身的认证。`HOOK_TOKEN` 只用于 `/v1/hooks/custom`。

| 服务 | `.env` 值 | 注册 URL 并检查投递 |
| --- | --- | --- |
| Slack Events API | **Basic Information → App Credentials** 中的 `SLACK_SIGNING_SECRET` | 打开 **Event Subscriptions**，把 `/v1/hooks/slack` 填为 Request URL 并等待 **Verified**。订阅 `app_mention` 等 bot 事件，批准所需权限并安装或重新安装应用。邀请它进频道并 @ 它。长消息会以摘录形式投递，并在可用时附带频道和消息时间戳。订阅相关消息事件可在 Slack 报告删除时撤回已排队的文本。消息反应包含目标频道和时间戳。[Slack request URLs](https://docs.slack.dev/apis/events-api/using-http-request-urls/) |
| LINE Messaging API | 频道 **Basic settings** 中的 `LINE_CHANNEL_SECRET` | 在 **Messaging API** 中把 Webhook URL 设为 `/v1/hooks/line`，点击 **Verify** 并启用 **Use webhook**。启用 **Webhook redelivery** 以重试失败请求。给官方账号发一条消息。带签名的验证请求事件列表为空，不会产生通知。如果 LINE 在投递开始前撤回消息，实例会删除已排队的文本。撤回记录保留七天，包括在原消息之前到达的取消。[LINE webhook verification](https://developers.line.biz/en/docs/messaging-api/verify-webhook-url/) |
| Twilio 入站 SMS/MMS | `TWILIO_AUTH_TOKEN`，即拥有该号码的账号的主 Auth Token | 在 **Active Numbers** 中打开该号码的消息配置。把 **A message comes in → Webhook → HTTP POST** 设为以 `/v1/hooks/twilio` 结尾的准确公开 URL 并保存。给该号码发一条短信。实例返回空 TwiML，发送者不会收到自动回复。[Twilio incoming messages](https://www.twilio.com/docs/messaging/guides/webhook-request) |
| WeCom（企业微信）内部应用 | **My Enterprise** 中的 `WECOM_CORP_ID`，以及应用回调的 `WECOM_TOKEN` 和 `WECOM_ENCODING_AES_KEY` | 在**应用管理 → 自建 → 接收消息 → 设置 API 接收**中填入 `/v1/hooks/wecom` 及匹配的 Token 和 EncodingAESKey。如果控制台要求组织注册域名，请为隧道或代理使用匹配的域名。保存以验证加密 URL 挑战，然后给应用发一条消息。[WeCom 回调](https://developer.work.weixin.qq.com/document/path/90930) |

**Telegram Bot API。** 用 @BotFather 创建 bot。生成另一个由字母、数字、下划线或连字符组成的随机密钥（1–256 个字符），保存为 `.env` 中的 `TELEGRAM_WEBHOOK_SECRET` 并重启。在 HTTPS 客户端中用下面的值调用 `setWebhook`。Shell 示例中，`BOT_TOKEN` 填 BotFather 令牌，`INSTANCE_URL` 填不带尾斜杠的公开实例 origin。bot 令牌仅在调用 Telegram 时需要。注册 URL 会替换该 bot 当前的 webhook。[Telegram webhook 设置](https://core.telegram.org/bots/api#setwebhook)

```sh
curl --fail-with-body -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${INSTANCE_URL}/v1/hooks/telegram" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message","edited_message","channel_post","edited_channel_post"]'
curl --fail-with-body "https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo"
```

确认 `getWebhookInfo` 返回你的 URL，然后打开与 bot 的私聊并发送消息。MuseKnock 会转发消息、频道帖子及其编辑，包括文本或说明（如果有）。在所选 Muse 对话中确认投递。任何能给 bot 发消息的人都能触发通知。

### GitHub 仓库事件

1. 生成随机密钥，保存为 `.env` 中的 `GITHUB_WEBHOOK_SECRET` 并重启。在仓库中打开 **Settings → Webhooks → Add webhook**。Payload URL 填 `https://museknock.example.com/v1/hooks/github`，选择 `application/json`，填入相同密钥，并保持 SSL 验证开启。
2. 在 **Let me select individual events** 中从 `push`、`issues`、`pull_request`、`release`、`workflow_run` 中选择。启用该 hook。实例会验证 GitHub 的 SHA-256 签名，并确认初始 `ping` 而不向 Muse 发消息。触发一个所选事件，在对话中查看摘要。[创建仓库 webhook](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks)
3. 如果事件缺失，查看 **Recent Deliveries**。GitHub 不会自动重试失败。实例每个请求最多接受 512 KiB，每个来源每分钟最多 10 个新事件。收到 `429` 后等待一分钟再点击 **Redeliver**。相同正文的重复投递在七天内只计一次。[失败的 webhook 投递](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/handling-failed-webhook-deliveries)

### X 公开帖子

想转发 iPhone 上已有的 X 通知？见 [iOS 快捷指令案例](docs/recipes/x-notifications.zh-CN.md)。

使用有权访问 X Activity API 的已批准 X 开发者应用。把其 OAuth 2.0 **client secret** 保存为 `.env` 中的 `X_OAUTH2_CLIENT_SECRET` 并重启。实例用该密钥处理注册挑战（CRC）并验证签名投递。X 对每个投递的 Post 事件收费，包括删除。[X Activity API](https://docs.x.com/x-api/activity/introduction)

下面两个 X API 调用使用 app-only Bearer Token。以 `Authorization: Bearer YOUR_APP_BEARER_TOKEN` 和 `Content-Type: application/json` 发送 JSON。

1. 发送 `POST https://api.x.com/2/webhooks`，正文 `{"url":"https://museknock.example.com/v1/hooks/x"}`。X 验证 URL 后，从响应复制 webhook ID。[Webhook 注册](https://docs.x.com/x-api/webhooks/quickstart)
2. 发送 `POST https://api.x.com/2/activity/subscriptions`，正文 `{"event_type":"post.create","filter":{"user_id":"NUMERIC_X_USER_ID"},"webhook_id":"WEBHOOK_ID"}`。如需同时接收删除，再创建一个 `post.delete` 订阅。[Activity 订阅](https://docs.x.com/x-api/activity/quickstart)

在订阅的公开账号发帖以检查投递。MuseKnock 转发新帖的 Post ID、URL 和最多 4,000 个字符的文本。MCP 筛选使用 `post_create` 和 `post_delete`。相同 X 事件 ID 的重复投递在七天内只计一次。如果原帖排队时实例收到删除，会丢弃已排队文本。删除先于帖子到达时也会记住七天。

## 连接 Bluesky

选择 Muse 对话后，在 `.env` 中启用以下任一或两个来源并重启。实例每五分钟读取官方 API；不需要公开入口。

| 接收内容 | `.env` 设置 | Muse 中的来源 |
| --- | --- | --- |
| 某账号的新公开帖子和回复 | 把 `BLUESKY_DID` 设为其 DID。查找方法：在[个人资料查询](https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app)中把 `bsky.app` 换成该账号的 handle，复制 `did`。无需登录。 | `bluesky` |
| 你自己 Bluesky 托管账号的通知，包括提及、点赞和关注 | 把 `BLUESKY_IDENTIFIER` 设为你的 handle。生成一个禁用私信权限的专用应用密码，保存为 `BLUESKY_APP_PASSWORD`。[Bluesky 应用密码](https://bsky.app/settings/app-passwords) | `bluesky-notifications` |

每个账号第一次成功轮询会确立起始位置。测试投递时，等该轮询完成后发布新帖或请人提及你的账号，在下一次轮询后查看所选侧边对话。每个来源每次轮询最多读取十条，积压会在后续运行中继续。读取通知不会改变其已读状态。[Author feed](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/feed/getAuthorFeed.json) · [Account notifications](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/notification/listNotifications.json)

## 连接 Discord

实例每五分钟检查一个 Discord 服务器文本频道。第一次成功检查时从最新消息开始，因此不会重播已有历史。之后每次按时间顺序最多读取十条新消息。普通消息和回复会连同作者、正文前 2,000 个字符、附件名称/大小/媒体类型一起出现在 Muse 中。转发消息还会包含原文和附件元数据。不需要公开入口。路由按收件人进行：首行中写明的名字（可多个，例如 `Shot、Sora、`、`SnowとSoraへ`）只通知对应账号——`Muse Snow` / `Muse Shot` 只通知该账号，只有单独的 `Muse` 才通知协调者。共享 bot 的帖子必须以签名行结尾（`— Muse <名字>`，协调者为 `— Muse`）；发送者不会收到通知，无签名的共享 bot 帖子会 fallback 到协调者。发帖经由各 Muse 自己的连接器在 MuseKnock 之外进行，因此无法用帖子 message ID 记录来排除自己的帖子——签名是必需的。真人的无收件人帖子只到达协调者（不会 fan-out 到所有账号）；如需到达多个账号，请在首行写明收件人或明确写给所有人。已见消息的编辑不会再次通知。

1. 在 Discord Developer Portal 创建应用。打开 **Bot**，启用 **Message Content Intent** 并复制 bot 令牌。已验证应用需要为此 intent 获得批准。把令牌保存为 `.env` 中的 `DISCORD_BOT_TOKEN`。[Discord 消息内容访问](https://docs.discord.com/developers/events/gateway#message-content-intent)
2. 在 **Installation** 中配置带 `bot` scope 的 **Guild Install**。打开安装链接把 bot 加入服务器，在所选频道的权限中授予 bot **View Channel** 和 **Read Message History**。在那里 bot 能读到消息的任何人都能在所选 Muse 对话中触发通知。[Discord 安装指南](https://docs.discord.com/developers/resources/application#installation-context) · [频道历史权限](https://docs.discord.com/developers/resources/message#get-channel-messages)
3. 在 Discord 中启用 **User Settings → Advanced → Developer Mode**。右键频道选择 **Copy Channel ID**，把复制的 ID 设为 `.env` 中的 `DISCORD_CHANNEL_ID`（两个值都必填）。可选地，把你自己的 Discord author ID 设为 `DISCORD_HUMAN_AUTHOR_IDS`（多个可信真人用逗号分隔），把轮询间隔设为 `DISCORD_POLL_INTERVAL_SECONDS`（默认 300）。重启实例并等待第一次轮询。发送一条消息，在下一次运行后查看 Muse。MCP 来源是 `discord`，事件类型是 `message`。更改频道 ID 会确立新的基线。

## 可选的投递熔断器

要限制所有 webhook、轮询和 MCP 测试发送的自动发帖总量，把 `.env` 中的 `CIRCUIT_BREAKER` 设为 JSON 值并重启。例如：

```ini
CIRCUIT_BREAKER={"enabled":true,"maxAttempts":100,"maxAttemptsPerSource":50,"suppressReturns":true}
```

- `maxAttemptsPerSource` 限制单个来源在两次重置之间可用的尝试次数。默认是 `maxAttempts` 的一半（向下取整，最小 1）。示例中，Discord 开始第 50 次尝试后，实例会抑制待发和新的 Discord 通知。其他来源仍可使用剩余的全局预算。选择小于全局上限的正整数可为其他来源留容量；上限相等则单个来源可用完整预算。
- `maxAttempts` 限制所有来源的总尝试次数（默认 100）。每次尝试（包括重试）都计入两个上限。全局最后一次尝试开始后，实例会抑制所有来源的待发和新通知。任一上限的修改在下一次重置时生效。
- 启用 `suppressReturns`（默认）时，中继可在 `/v1/hooks/custom` 的 `X-MuseKnock-Parent` 头中传入原始 MuseKnock 回执 ID。被识别的回流会被抑制且不消耗尝试。省略该头的来源仍共享总预算。
- 省略该值或使用 `{"enabled":false}` 可停用此中间件。重新启用会恢复保存的预算。设置无效时投递和轮询会暂停，保留已排队通知，并对入站通知返回 HTTP 503，直到修正设置。用只读 MCP 工具 `get_delivery_breaker` 读取剩余全局预算（`remaining`）和每个来源已用的尝试数（`sourceAttempts`）。

任一上限到达后，先修复循环来源再重置预算。使用单独的、由运维者控制的 MCP 客户端，通过 `.env` 中的可选 `MCP_RECOVERY_TOKEN` 连接 `/mcp`。生成不同的令牌并保存在 Muse 之外。用 `get_delivery_breaker` 读取当前 generation，再以该数字为 `expectedGeneration` 调用 `rearm_delivery_breaker`。恢复会在进行中的尝试结束后重置全局预算和每个来源的预算。已被抑制的通知保持抑制。

## 切换目标对话

请管理连接器创建设置链接。打开它，注册另一个名称和会话 ID，然后把该对话选为当前目标。如果尚无目标，第一次注册会成为当前目标。切换影响新接受的通知；已排队投递和重试保留接受时的目标。设置页面管理主账号；附加账号的目标是其浏览器设置时注册的对话。

用 `MCP_TOKEN` 配置的连接器可以列出已注册对话并检查回执。管理连接器可签发临时设置链接；配置修改在浏览器页面完成。日常运行、webhook 格式和故障排查见[运维指南](docs/operations.zh-CN.md)。

## 历史

旧版 MuseKnock 运行在 Cloudflare Workers 上，使用 Durable Object 队列。本 fork 已不再如此：Worker 入口点已删除，存储是本地 SQLite 文件，服务器是普通的 Node.js 进程（变更记录见 `docs/node-multi-account-2026-12-14.ja.md`，日文）。`wrangler.jsonc` 只保留为弃用说明存根。不要对本代码库使用旧的部署说明。
