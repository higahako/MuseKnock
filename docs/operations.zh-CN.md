# MuseKnock 运维与自定义指南

[English](operations.md) · [日本語](operations.ja.md) · **简体中文**

MuseKnock 作为单个 Node.js 进程运行在你控制的设备上。配置位于 `.env`（用 `node --env-file=.env` 加载，权限 `600`），重启后生效。状态——通知队列、配对、加密凭据、轮询检查点——位于一个 SQLite 文件（默认 `./museknock.db`，可用 `MUSEKNOCK_DB` 修改）。服务器默认监听 `127.0.0.1:8787`（`HOST` / `PORT`）；除非你在前面放自己的隧道或反向代理，否则没有公开入口。包括多账号在内的首次设置见[快速开始](../README.zh-CN.md#快速开始)。

## 日常运行

- 启动：更新代码后先运行一次 `npm run build`，然后 `npm start`。开发时不想构建可用 `npm run dev` 直接运行 TypeScript 源码。
- 用设备的服务管理器（systemd、launchd、Termux services 等）常驻运行；编辑 `.env` 或更新代码后重启。进程运行期间，轮询（Discord/Bluesky）每五分钟一次，投递 watchdog 每分钟一次；设备休眠或进程停止时通知在队列中等待，轮询从检查点恢复。
- 把 `.env`（尤其是 `CREDENTIAL_ENCRYPTION_KEY`）备份到密码管理器，把 SQLite 文件纳入常规设备备份。没有加密密钥时数据库本身无用；只有密钥也无法恢复已排队通知。
- 日志输出到 stdout/stderr，包含设置失败的阶段名和状态码，绝不包含秘密值。

## 首次授权设备

首次设置请使用目标侧边对话中的浏览器设置链接。[快速开始](../README.zh-CN.md#快速开始) 当 Muse 发送一次性验证码时优先使用验证码；密码输入是备选。为附加账号索取链接时，把其标签作为 `account` 传入。

**如果浏览器授权失败**，通过 Bluetooth 授权实例。

1. 在支持 Bluetooth、装有 Node.js 22.12 或更高版本和 uv 的 Mac 上，在仓库中运行 `npm ci` 然后 `npm run pair`。输入实例的公开 HTTPS 地址、其 `MCP_ADMIN_TOKEN` 和你的 Gadget SDK 令牌。也可以打开 `Pair MuseKnock.command` 使用浏览器表单。Mac 必须能通过该地址访问实例，因此需要你的隧道或代理。
2. 在 Mac 对话框中输入 iPhone **Settings → General → About** 中的 Bluetooth 地址。在 iPhone 的 Muse 中启用 **Settings → Devices → Allow community devices**，点 **+** 并选择 Mac 上显示的 `MuseGadget…` 名称。
3. 在 iPhone 上开始连接后，在 Mac 上选择 **Allow**，并继续完成 Muse 中的社区设备提示。
4. Mac 确认实例已保存配对后，请 Muse 生成设置链接，注册目标侧边对话，并验证测试通知。

Mac 在把连接与所选 iPhone 的 Bluetooth 绑定匹配后会请求批准。如果 macOS 无法解析绑定，或想使用原始的一次性验证码流程，运行 `npm run pair -- --no-direct`，或在浏览器表单中取消勾选 **Pair directly in Muse and approve on this Mac**。按 Mac 提示用 nRF Connect 等 BLE 读取工具写入验证码，然后回到 Muse。

如果主账号已有有效配对，可以从 `.env` 引导：把匹配的 `MUSE_NODE_ID`、`MUSE_SDK_TOKEN` 和 `MUSE_REFRESH_TOKEN` 一起设置并重启。通过管理连接器调用 `begin_muse_pairing`；返回 `configured` 后继续注册侧边对话。附加账号不能用此方式引导；请在浏览器中授权。

配对命令从 `begin_muse_pairing` 获取节点 ID，并把节点 ID、SDK 令牌和设备刷新令牌发送给实例。实例用 `CREDENTIAL_ENCRYPTION_KEY` 加密它们。授权后请 Muse 生成设置链接，并在浏览器中注册已有的侧边对话。

实例从授权命令导入凭据时，会在激活前向 Muse 刷新验证。对于已保存配对，`begin_muse_pairing` 报告最近一次刷新结果。`unverified` 表示实例尚未确认凭据，`verified` 表示刷新成功，`rejected` 表示 Muse 拒绝了凭据。

## 排查未收到的通知

请 Muse 检查回执 ID 的投递状态。设置连接器之前，也可以用相同的 `Idempotency-Key` 重复原始 webhook。多账号时每个账号有自己的副本和回执；`get_delivery_status` 会报告回执属于哪个账号。

| 状态 | 含义 |
| --- | --- |
| `queued` | 等待投递尝试。检查已保存配对、设备授权和 VM 租约。如果 Muse 对发帖返回 HTTP 429，实例会保留正文并在投递预算和过期窗口内重试。 |
| `sending` | 实例已领取该事件，正在连接或发帖。 |
| `sent` | Muse 已确认发帖。打开实例接受通知时所选的侧边对话。 |
| `suppressed` | 实例停止了投递。来源规则、已撤回消息或熔断器都可抑制已排队事件。`message_retracted` 表示投递前 Slack 或 X 删除了消息，或 LINE 撤回了消息。熔断决定请查看回执的 `reason`。`source_open` 表示该来源达到上限，`circuit_open` 表示总尝试次数达到全局上限。实例在发帖前会立即检查对话是否存在。`side_chat_missing` 回执表示 Muse 返回 404。在设置页面选择已有对话可恢复新投递。已被抑制的通知保持抑制。 |
| `expired` | 通知在收到后等待了一小时，投递窗口已关闭。 |
| `unknown` | 可能已发送后实例无法确认结果，或两分钟投递授权已过期。发送另一条通知前先查看侧边对话。 |

如果投递在提交前失败，该投递等待重试期间其他对话仍可收到通知。如果帖子可能已经到达 Muse，实例记录 `unknown` 并把决定留给你。这样可避免确认丢失时重复发帖。[Gadget SDK 对话传输](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/src/musegadget/link_client.py)

每个回执保留其设备配对、VM 和会话 ID。如果更改配对或 VM 配置，请在过期前恢复以继续等待中的投递。每个新配对都要在设置页面注册目标。

## 恢复凭据加密密钥

实例用 AES-256-GCM 加密保存的 Muse 设备令牌和 Bluesky 会话。把 `CREDENTIAL_ENCRYPTION_KEY` 保存在密码管理器中，并为本实例永远使用同一密钥。如果 `get_setup_status` 报告 `credentialStorageReady: false`，检查 `.env` 并从备份恢复原值，然后重启。替换密钥无法打开用丢失密钥加密的记录。如果原密钥不可用，停止实例，把旧数据库文件移开，用新数据库和新密钥启动，并为每个账号重新进行初始设置。

## 更新设备授权

要替换已被撤销的主账号配对，可以重置它（`POST /v1/setup/reset`，见 README）并索取新的浏览器设置链接，或打开同一实例地址的配对页面选择 **Replace existing pairing**，然后重新注册侧边对话。已有发送方和连接器保持其 URL 不变。待发投递保留原配对。如果在 `.env` 中配置了三个 Muse 引导值，在那里修正错误的 SDK 令牌并重启。要从这些值切换到新配对，先确认实例能打开已保存凭据，再把三个值一起删除、重启并运行替换。终端会话运行 `npm run pair -- --replace`。

配对被撤销的附加账号，在清除其已保存配对后索取该标签的浏览器设置链接重新授权；期间其他账号继续工作。尚无按账号重置的端点，因此如果 `create_browser_setup_link` 报告该账号已配对，请等待按账号重新授权的流程，或在手动编辑数据库前寻求帮助。

实例使用 `api.muse.ai` 的标准设备 API 和 `hatch.metaaivm.com` 的加密 Link 网关。如果设置了 `MUSE_VM_ID`，注册只搜索该 VM。确认设备对它有租约。否则注册先检查默认 VM（如有），再搜索其他已租用 VM 直到找到对话。选择已注册名称时，实例检查为该名称保存的 VM。要重新搜索对话，在设置页面用相同名称和会话 ID 重新注册。更改 `MUSE_VM_ID` 会切换到另一组对话注册，不会移动已有注册。[Gadget SDK 设备 API](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/src/musegadget/muse_api.py)

## 发送 Webhook

向你的公开实例地址发送 `POST /v1/hooks/custom`，以 `HOOK_TOKEN` 为 Bearer 令牌。在设置页面更改暂停和筛选规则时，来源名用 `custom`。

| 输入 | 行为 |
| --- | --- |
| `application/json` 或 `+json` 子类型 | 检查 JSON 语法并投递原始文本，保留整数值和空白。 |
| `text/plain` 或无 Content-Type | 按收到原样投递文本。 |
| `application/x-www-form-urlencoded` | 把字段转换为名称/值对数组，以保留重复字段名。 |
| `X-Event-Type` | 筛选使用的事件类型。默认为 `notification`。来源名和事件类型为 1 到 64 个字符，以小写 ASCII 字母或数字开头，后续还可包含 `_` 和 `-`。 |
| `Idempotency-Key` | 来源内唯一的事件标识。最多 128 个可打印 ASCII 字符，不含空格。省略则每个 POST 都视为新事件。 |

请求正文和解码后文本各最多 32 KiB。只包含你打算发送给 Muse 的信息。实例在接受每个新事件时记录每个账号当前的目标，并 fan-out 到所有已配置账号。

内置服务端点接受最多 512 KiB 的请求正文。每条生成的通知最多包含 32 KiB 文本。它们以服务期望的格式回复。在设置页面用 URL 中的来源名（例如 `telegram`）和事件类型（例如 `edited_message`）暂停或筛选通知。[服务设置](../README.zh-CN.md#直接连接服务)

每个来源在滚动 60 秒内最多提交 10 个新事件。超出请求收到 HTTP `429` 和 `Retry-After: 60`。所有来源合计，存储在滚动 60 秒内最多授权三次投递尝试，一次一个。重试计入此上限。回执查询和去重覆盖收到后七天。下一次存储操作会应用过期并删除旧历史。上限定义在 `src/store.ts`。

## MCP 工具

用 Bearer 令牌连接公开实例地址的 `/mcp`（或从设备本身连接 `http://127.0.0.1:8787/mcp`）。`MCP_ADMIN_TOKEN` 为管理角色，`MCP_TOKEN` 为只读，`MCP_RECOVERY_TOKEN` 为熔断恢复角色。未授权请求得到 `401`。

| 工具 | 参数与结果 | 访问 |
| --- | --- | --- |
| `begin_muse_pairing` | 可选 `account`、`replace`。返回节点 ID 和私有登录步骤，或已保存配对的最近验证结果。授权命令用 `replace: true` 请求替换。 | 管理 |
| `create_browser_setup_link` | `sessionId`（目标侧边对话 ID），可选 `account` 标签（省略为主账号）。签发有效期十分钟的一次性 Gadget 授权链接。已配对账号请先重置。 | 管理 |
| `create_settings_link` | 返回指向 `/v1/setup/settings` 的一次性链接。在浏览器打开以注册或选择对话（主账号）并更改来源规则。链接和浏览器会话十分钟后过期。 | 管理 |
| `get_setup_status` | 从本地配置返回 `deviceConfigured`、`credentialStorageReady`、`active`、`ready` 和按账号的 `accounts` 摘要。`CIRCUIT_BREAKER` 设置无效时返回 `ready: false` 和 `reason: invalid_circuit_breaker`。 | 只读 |
| `send_test_notification` | `requestId`（UUID），可选 `account`（省略测试所有账号）。为每个目标账号当前对话排队一条固定测试通知并返回回执。来源是 `museknock-test`，事件类型是 `test`。 | 管理 |
| `list_side_chats` | 可选 `account`。列出本地注册的名称和会话 ID，并按账号指出当前目标。 | 只读 |
| `list_sources` | 无参数。列出有回执历史或投递规则的来源。 | 只读 |
| `get_delivery_status` | `id`（回执 ID）。返回投递元数据，包括账号，不含事件正文。 | 只读 |
| `get_delivery_breaker` | 返回全局预算和每个来源已用的尝试数。 | 只读 |
| `rearm_delivery_breaker` | `expectedGeneration`。达到上限且所有进行中发送结束后重置两个预算。 | 恢复 |

设置链接是临时能力。请保密，只在你的实例地址打开，并亲自在浏览器提交修改。页面要求同源表单提交，打开链接后使用 HTTP-only cookie。注册名称区分大小写，修剪后 1 到 64 个字符。以 Unicode 字母或数字开头，之后可用字母、数字、组合标记、空格、句点、下划线和连字符。会话 ID 区分大小写，接受 1–64 个 ASCII 字母、数字或连字符。注册和选择会在更改目标前向 Muse 验证会话存在。使用已有侧边对话的 ID。在实例能加载配对且有当前目标之前，已认证通知返回 HTTP `503`。

轮换 webhook 或 MCP 令牌时，更新 `.env` 中对应值，重启实例，并更新使用每个令牌的发送方或连接器。如果 Telegram webhook 密钥也被用作 MCP 或通用 webhook 令牌，把两者都轮换为独立值，并用 `setWebhook` 注册新的 Telegram 密钥。

## 可选的 CLI 配置

使用 Node.js 22.12 或更高版本，在本仓库运行 `npm ci` 和 `npm run setup`，在 `.env` 中生成本地令牌（权限 `600`，保留已有值）。自行添加 `MUSE_SDK_TOKEN` 和任何附加账号，构建并启动实例。已有实例请使用原始加密密钥：`npm run setup` 从不替换已设置的值。
