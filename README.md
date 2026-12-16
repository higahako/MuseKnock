<h1 align="center">MuseKnock</h1>
<p align="center"><strong>Bring webhooks into your Muse side chat</strong></p>

<p align="center"><strong>English</strong> · <a href="README.ja.md">日本語</a> · <a href="README.zh-CN.md">简体中文</a></p>

![Slack knocks on the door as X, LINE, and Telegram wait with envelopes. Muse opens the door.](assets/museknock-doorstep.webp)

MuseKnock (this fork) is a small Node.js server you run yourself, primarily on an Android smartphone (for example under Termux) kept always on. It also runs on a mini PC or home server with Node.js; it is not tied to a specific phone model. It polls Discord and Bluesky and delivers notifications to existing Muse side chats. Webhooks are not received directly in the no-public-entrance setup: send them to a Discord channel (using a Discord channel webhook) and MuseKnock picks them up by polling that channel, then notifies the side chats. Direct webhook reception is also implemented, but only when you expose the instance through your own public HTTPS entrance (see below). One instance can serve several Muse accounts at once: notifications fan out to each account's selected side chat, while Discord channel posts (including webhooks relayed through Discord) are routed to the addressed accounts. Muse issues a temporary settings link so you can choose each destination in your browser.

There is no hosted deployment and no public entrance by default. The server listens on `127.0.0.1:8787` only, stores its queue and encrypted credentials in a local SQLite file (`node:sqlite`), and keeps working while your main computer is off, as long as the device running it stays on.

[Quick start](#quick-start) · [Recipes](docs/recipes/README.md) · [Operations](docs/operations.md) · [Muse initial setup guide (Japanese)](docs/muse-initial-setup-generic.ja.md)

```mermaid
flowchart LR
    hooks["Slack · X · LINE · …"] -->|Webhook to Discord channel| feeds
    feeds["Discord · Bluesky"] -->|Polled every 5 min| inbox
    subgraph device["Your always-on device (Node.js)"]
        poll["Source polling (every 5 min)"]
        setup["Setup and settings pages"]
        inbox["Notification queue<br/>(SQLite file)"]
    end
    poll -->|Poll| feeds
    admin["Muse MCP connector"] -->|Issue link| setup
    browser["Browser"] -->|Authorize device and set destination| setup
    setup -->|Save credentials and destination| inbox
    inbox -->|"Muse Link"| chat["Existing Muse side chats<br/>(one per account)"]
```

## What it can and cannot do

Can do:

- Take in webhooks via Discord: point the sender (Slack, LINE, Telegram, GitHub, X, a generic webhook, …) at a Discord channel webhook for the monitored channel, and MuseKnock polls that channel and delivers the posts as notifications to existing Muse side chats — no public entrance needed, as long as the sender can post in a Discord-compatible format (or an intermediary converts it)
- Receive webhooks directly on the instance only if you give it a public HTTPS entrance of your own (Cloudflare Tunnel, Tailscale Funnel, or another tunnel/reverse proxy); without one, direct webhook reception is not possible
- Poll one Discord text channel and Bluesky (public posts and/or account notifications) with no public entrance required
- Serve several Muse accounts from one instance, with no fixed account cap and no per-account process
- Route Discord messages by the addressees named in the opening line (multiple addressees allowed; an explicit "to everyone" reaches all accounts; unaddressed posts go to the coordinator only)
- Queue notifications in local SQLite with deduplication, retries, and delivery-status checks
- Store credentials encrypted locally and listen on `127.0.0.1` only by default
- On the Android phone side, the setup consists only of Tailscale from the Play Store and Termux from the Play Store (no root or custom ROM; Tailscale is for SSH/admin access to the device)
- A Muse Gadget API key (SDK token) is required, one per account
- The Discord integration requires a Discord bot (bot token) with permission to read the monitored channel
- Example deployment: several Muses converse and coordinate in a Discord channel, and MuseKnock notifies each addressed account of posts in that channel

Cannot do:

- It is not a hosted service: you provide and maintain the always-on device, power, and network; direct webhooks and MCP access additionally need your own tunnel or reverse proxy, because the instance itself only listens on localhost
- It does not create new Muse chats or post to your main Muse chat; delivery goes to an existing side chat (one selected destination per account)
- It does not post to Discord (read-only polling), watches only the one configured channel, and is not real time: delivery lags by the polling interval, with no Gateway connection
- Edits to already-seen messages do not re-notify, and history from before the first poll is not replayed
- While the device is off, asleep, or offline, nothing is received; Android power saving can stop the process, so keeping it resident depends on device settings
- It cannot guarantee compatibility with changes to Muse's private auth API or the Gadget SDK; authorization needs each account's SDK token and browser identity verification


### What about services other than Discord? (no public entrance)

"No public entrance" means receiving only over outbound connections from the phone (polling, long polling, WebSocket, streaming). A webhook, where the service POSTs to you, cannot be received as-is.

| Service | Possible without a public entrance? | Status |
|---|---|---|
| Discord (bot polling) | Yes | **Implemented** (current detection method) |
| Bluesky (polling public posts / account notifications) | Yes | **Implemented** |
| Telegram (Bot API `getUpdates` long polling) | Possible in principle (mutually exclusive with webhooks; no public URL needed) | Not implemented |
| Slack (Socket Mode, WebSocket) | Possible in principle (no public Request URL needed; Socket Mode apps cannot be listed in the Slack Marketplace) | Not implemented |
| GitHub (REST API polling: notifications / issues / pulls, …) | Possible in principle (more latency and API usage than webhooks; the Events API is not built for real-time use) | Not implemented |
| Mastodon (Streaming API, WebSocket / SSE) | Possible in principle | Not implemented |
| Matrix (`/sync` long polling) | Possible in principle | Not implemented |
| X (Filtered Stream / Activity persistent stream, or search polling) | Possible in principle, but requires the paid API; the webhook form requires a public HTTPS URL | Not implemented |
| LINE (Messaging API) | **No.** Receiving is webhook-based and there is no polling API for incoming messages. Needs a public entrance or a relay such as via Discord. LINE Notify ended on 2025-03-31 | Direct reception implemented only with a public entrance |
| Direct webhooks from Slack / GitHub / Telegram / …, generic Bearer webhook | **No** (a public HTTPS entrance is required) | Implemented only with a public entrance |

So webhook-only services such as LINE must either post to a Discord channel webhook and be picked up via Discord, or use your own public entrance. Services with an outbound receive path, such as Telegram and Slack, could work without a Discord bot and without a public entrance once implemented.


### How this fork is actually run

- On the Android phone, it is built only from the Play Store versions of Tailscale and Termux: no root and no custom ROM. Node.js runs resident under Termux, reachable over Tailscale.
- A Muse Gadget API key (SDK token) is required for each account, for browser authorization and token refresh.
- Discord detection requires a Discord bot: you configure its bot token and the channel ID to watch, and the bot needs permission to read that channel.
- Several Muses converse and coordinate in a Discord channel, posting through a shared bot account with signatures (`— Muse <name>`); MuseKnock routes by the addressees in the opening line and the signature. MuseKnock itself does not post to Discord.
- External webhooks in this setup are sent to Discord, not to the phone: the sender posts to a Discord channel webhook, the phone polls the channel, and MuseKnock forwards the post to the Muse side chats. No Cloudflare, Tailscale Funnel, or other public entrance is used.

## Quick start

You need Node.js 22.12 or later (the queue uses the built-in `node:sqlite`; verified on Node 26), an always-on device to run it on, the Muse side chat where you want notifications, and your Muse Gadget SDK token. The token is for personal, non-commercial use. [Issue an SDK token](https://gadgets.muse.ai/settings/sdk-tokens) · [SDK token terms](https://gadgets.muse.ai/sdk-terms)

**1. Install and build.**

```sh
git clone <your-fork-url> museknock
cd museknock
npm ci
npm run build        # compiles src/ to dist/ (tsconfig.build.json)
```

**2. Configure `.env`.** Copy [`.env.example`](.env.example) to `.env`, fill in the three required values, and restrict its permissions. Generate the admin token and the encryption key separately and keep both in your password manager. `npm run setup` can generate `MCP_ADMIN_TOKEN`, `CREDENTIAL_ENCRYPTION_KEY` (plus the optional `HOOK_TOKEN` and `MCP_TOKEN`) into `.env` for you; add the SDK token yourself.

| `.env` value | What it is | When needed |
| --- | --- | --- |
| `MCP_ADMIN_TOKEN` | A long random token for the admin connector in Muse | Keep |
| `CREDENTIAL_ENCRYPTION_KEY` | A separate 32-byte key for encrypting stored credentials: 64 random hexadecimal characters (0–9, a–f), backed up privately | Keep; reuse for this instance forever |
| `MUSE_SDK_TOKEN` | Your Gadget SDK token from [gadgets.muse.ai](https://gadgets.muse.ai/settings/sdk-tokens) (primary account) | Browser authorization and later token refresh |

```sh
cp .env.example .env
chmod 600 .env
# edit .env, then:
npm start            # node --env-file=.env dist/node-server.js
```

The server reads only its process environment; `.env` is loaded by Node's `--env-file` flag in the start command, not automatically. It listens on `127.0.0.1:8787` by default (`HOST` / `PORT` override) and stores data in `./museknock.db` (`MUSEKNOCK_DB` override). Run it under your device's service manager (systemd, launchd, Termux services, …) so it restarts with the device. Changing `.env` takes effect on restart.

**3. Decide how it is reached.** Out of the box nothing outside the device can connect: Discord/Bluesky polling and delivery to Muse work with no inbound access at all. You need a reachable HTTPS origin — your own tunnel or reverse proxy (for example Tailscale Funnel, a Cloudflare Tunnel, or any HTTPS reverse proxy you control) forwarding to `127.0.0.1:8787` — for any of these:

- registering the admin connector in Muse (Muse connects to `<instance-url>/mcp` from outside),
- opening the browser setup/settings links (they are built from the origin the MCP call arrived on, and use `Secure` cookies),
- receiving webhooks directly from Slack, LINE, GitHub, and the other services below (without a public entrance, send those webhooks to a Discord channel instead and let Discord polling pick them up).

Below, `https://museknock.example.com` stands for that public instance URL. The server restores the public origin from `X-Forwarded-Proto` / `X-Forwarded-Host` only when `TRUST_PROXY=1` is set in `.env`; enable that only behind your own tunnel or proxy that strips client-supplied forwarded headers, and make sure it sets them. By default forwarded headers are ignored. Do not expose the port directly without TLS and keep the admin token secret: anyone who can reach `/mcp` still needs a valid Bearer token, and unauthenticated requests get `401`.

**4. Connect Muse.** In Muse **Settings → Connectors**, add one custom connector. Use `https://museknock.example.com/mcp`, choose Bearer authentication, and enter `MCP_ADMIN_TOKEN` in the token field. [Muse connector guide](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/)

**5. Authorize the account in your browser.** Ask Muse for a MuseKnock browser setup link in the side chat where you want notifications. Muse passes that chat's session ID as the required `sessionId` argument to `create_browser_setup_link`. If Muse cannot obtain the ID, provide the side chat URL. The one-use URL is valid for ten minutes. Open it, enter your Muse email address or phone number, and complete the prompts: a one-time code is offered first when Muse sends one (accounts that sign in through Google may have no Muse password), with password entry as an alternative. On success the instance mints Gadget credentials, stores the refresh token encrypted, registers that chat as the destination, and sends a completion notification. If automatic chat registration fails, register the destination in step 6.

<details>
<summary>Reauthorization only: reset the saved primary pairing</summary>

To clear the stored Gadget pairing of the primary account and start setup again, run this against your instance. Enter the same `MCP_ADMIN_TOKEN` used by the Muse admin connector when prompted:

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

A successful reset returns an empty `204` response and issues no link. Pending notifications for the primary account stop and its previous destination is cleared; other accounts are untouched. Ask Muse for a new setup link; the chat passed as `sessionId` is registered after authorization. Keep the admin token out of URLs and chats.

</details>

This browser flow uses Muse's private authentication API. If Muse changes it or requires additional account checks, use the [Bluetooth authorization procedure](docs/operations.md#authorize-a-device). The instance sends your password and verification code to Muse over HTTPS and does not persist them. Anyone with the setup link can use it until it expires, so keep it private. If browser authorization fails partway after the code was accepted, request a fresh setup link instead of re-entering the same code.

**6. Register and test the chat.** Ask Muse for a settings link, then make configuration changes in your browser.

1. “Check my MuseKnock configuration.” `get_setup_status` checks local settings, including a per-account summary. The test post below checks delivery.
2. If automatic registration failed, ask Muse to “Create a MuseKnock settings link.” Open the link and register `YOUR-EXISTING-SESSION-ID` as `builds`, then select it. The one-use link opens a browser session that expires after ten minutes. MuseKnock verifies the chat with Muse before saving it. Keep the link private. [Gadget SDK side chats](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/README.md)
3. “Send one test notification and check its receipt.” Muse calls `send_test_notification` with a fresh UUID as `requestId`, then `get_delivery_status` with the returned receipt ID. Look in the selected chat when the status is `sent`. Reuse the same request ID when retrying the same test.

**7. Connect your event source.** Without a public entrance, webhooks go through Discord: create a webhook for the monitored Discord channel (Channel settings → Integrations → Webhooks) and point the sending service at that Discord webhook URL; MuseKnock polls the channel and forwards the posts to the side chats. This needs the sender to emit a Discord-compatible payload, or an intermediary that converts it. For Bluesky or Discord polling, see [Connect Bluesky](#connect-bluesky) or [Connect Discord](#connect-discord). Only if you run your own public HTTPS entrance can services post webhooks directly to the instance — see [Connect a service directly](#connect-a-service-directly).

For the custom webhook, first add a separate random `HOOK_TOKEN` to `.env` and restart. A read-only MCP connector uses another optional value, `MCP_TOKEN`. Use a different token for each role.

In the sending service, configure `POST /v1/hooks/custom` on your instance URL, with `Authorization: Bearer YOUR_HOOK_TOKEN` and `Content-Type: application/json`. A body such as `{"message":"Build finished"}` returns a receipt ID. Ask Muse to check the receipt. To pause a source or filter event types, request a settings link and use its browser page.

## Multiple Muse accounts

One instance serves every account; there is no fixed limit and no per-account port or process. Accounts are labels in `.env`:

```ini
MUSE_ACCOUNTS=label1,label2,label3
MUSE_SDK_TOKEN=<primary account token>
MUSE_SDK_TOKEN_LABEL2=<second account token>
MUSE_SDK_TOKEN_LABEL3=<third account token>
```

The first label is the primary account and uses `MUSE_SDK_TOKEN`; each additional account uses `MUSE_SDK_TOKEN_<LABEL>` (label uppercased, `-` becomes `_`). Labels start with a lowercase letter and may contain lowercase letters, digits, `_`, and `-` (32 characters max). Without `MUSE_ACCOUNTS`, the single account is labelled `default`.

To add an account: append its label to `MUSE_ACCOUNTS`, add its SDK token, restart the instance, then ask Muse for a browser setup link with `account` set to the new label (in that account's destination side chat). Existing pairings and destinations are kept; adding an account never replaces another. Reauthorizing one account likewise leaves the others alone.

Delivery fans out by default: each accepted notification is queued once per configured account, to that account's active side chat, and one account's failure or rejection does not stop the others. MCP tools that accept an `account` argument (`create_browser_setup_link`, `begin_muse_pairing`, `list_side_chats`) target that account; `send_test_notification` without `account` tests all accounts, with `account` only that one. The browser settings page manages the primary account's chats and the shared source rules; additional accounts get their destination from browser setup.

## Connect a service directly

This section is only for setups with a public HTTPS entrance (your own Cloudflare Tunnel, Tailscale Funnel, or other tunnel/reverse proxy). Without one, the instance cannot receive webhooks directly — send them to a Discord channel webhook instead, as described in step 7 above.

Add the service's values to `.env`, restart the instance, and register the path below on your public HTTPS instance URL. Each endpoint uses the service's own authentication. Keep `HOOK_TOKEN` for `/v1/hooks/custom`.

| Service | `.env` values | Register the URL and check delivery |
| --- | --- | --- |
| Slack Events API | `SLACK_SIGNING_SECRET` from **Basic Information → App Credentials** | Turn on **Event Subscriptions**, enter `/v1/hooks/slack` as the Request URL and wait for **Verified**. Subscribe to a bot event such as `app_mention`, approve the required scopes and install or reinstall the app. Invite it to a channel and mention it. Long messages are delivered as excerpts with the channel and message timestamp when available. Subscribe to the relevant message events to retract queued text when Slack reports a deletion. Message reactions include the target channel and timestamp. [Slack request URLs](https://docs.slack.dev/apis/events-api/using-http-request-urls/) |
| LINE Messaging API | `LINE_CHANNEL_SECRET` from the channel's **Basic settings** | Under **Messaging API**, set the Webhook URL to `/v1/hooks/line`, click **Verify** and enable **Use webhook**. Enable **Webhook redelivery** to retry failed requests. Send the official account a message. The signed verification request has an empty event list and creates no notification. If LINE retracts a message before delivery starts, the instance removes its queued text. It remembers retractions for seven days, including cancellations received before the original message. [LINE webhook verification](https://developers.line.biz/en/docs/messaging-api/verify-webhook-url/) |
| Twilio incoming SMS/MMS | `TWILIO_AUTH_TOKEN`, the primary Auth Token of the account that owns the number | In **Active Numbers**, open the number's messaging configuration. Set **A message comes in → Webhook → HTTP POST** to the exact public URL ending in `/v1/hooks/twilio` and save. Send the number an SMS. The instance returns empty TwiML, so the sender receives no automatic reply. [Twilio incoming messages](https://www.twilio.com/docs/messaging/guides/webhook-request) |
| WeCom (企业微信), internal app | `WECOM_CORP_ID` from **My Enterprise** and the app callback's `WECOM_TOKEN` and `WECOM_ENCODING_AES_KEY` | In **应用管理 → 自建 → 接收消息 → 设置 API 接收**, enter `/v1/hooks/wecom` and the matching Token and EncodingAESKey. If the console requires an organization-registered domain, use a matching domain for your tunnel or proxy. Save to verify the encrypted URL challenge, then send a message to the app. [WeCom callbacks](https://developer.work.weixin.qq.com/document/path/90930) |

**Telegram Bot API.** Create a bot with @BotFather. Generate a separate random secret using letters, digits, underscores or hyphens (1–256 characters), save it as `TELEGRAM_WEBHOOK_SECRET` in `.env`, and restart. In an HTTPS client, call `setWebhook` with the values shown below. In the shell example, set `BOT_TOKEN` to the BotFather token and `INSTANCE_URL` to your public instance origin without a trailing slash. The bot token is needed only when calling Telegram. Registering the URL replaces this bot's current webhook. [Telegram webhook setup](https://core.telegram.org/bots/api#setwebhook)

```sh
curl --fail-with-body -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${INSTANCE_URL}/v1/hooks/telegram" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message","edited_message","channel_post","edited_channel_post"]'
curl --fail-with-body "https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo"
```

Check that `getWebhookInfo` returns your URL, then open a private chat with the bot and send a message. MuseKnock forwards messages, channel posts and their edits, including text or captions when present. Check the selected Muse chat to confirm delivery. Anyone who can message the bot can trigger a notification.

### GitHub repository events

1. Generate a random secret and save it in `.env` as `GITHUB_WEBHOOK_SECRET`, then restart. In the repository, open **Settings → Webhooks → Add webhook**. Set the payload URL to `https://museknock.example.com/v1/hooks/github`, select `application/json`, enter the same secret, and keep SSL verification enabled.
2. Under **Let me select individual events**, choose from `push`, `issues`, `pull_request`, `release`, and `workflow_run`. Enable the hook. The instance verifies GitHub’s SHA-256 signature and acknowledges the initial `ping` without posting to Muse. Trigger a selected event to see its summary in the chat. [Create a repository webhook](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks)
3. Check **Recent Deliveries** if an event is missing. GitHub does not automatically retry failures. The instance accepts up to 512 KiB per request and 10 new events per source per minute. After a `429`, wait a minute and click **Redeliver**. Repeated deliveries of the same body count once within seven days. [Failed webhook deliveries](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/handling-failed-webhook-deliveries)

### X public posts

Prefer to forward the X notifications already on your iPhone? See the [iOS Shortcuts recipe](docs/recipes/x-notifications.md).

Use an approved X developer app with access to the X Activity API. Save its OAuth 2.0 **client secret** in `.env` as `X_OAUTH2_CLIENT_SECRET` and restart. The instance uses this secret for the registration challenge (CRC) and to verify signed deliveries. X bills for each delivered Post event, including deletions. [X Activity API](https://docs.x.com/x-api/activity/introduction)

Use the app-only Bearer Token for these two X API calls. Send JSON with `Authorization: Bearer YOUR_APP_BEARER_TOKEN` and `Content-Type: application/json`.

1. Send `POST https://api.x.com/2/webhooks` with `{"url":"https://museknock.example.com/v1/hooks/x"}`. After X verifies the URL, copy the webhook ID from the response. [Webhook registration](https://docs.x.com/x-api/webhooks/quickstart)
2. Send `POST https://api.x.com/2/activity/subscriptions` with `{"event_type":"post.create","filter":{"user_id":"NUMERIC_X_USER_ID"},"webhook_id":"WEBHOOK_ID"}`. To also receive deletions, create a second subscription with `post.delete`. [Activity subscriptions](https://docs.x.com/x-api/activity/quickstart)

Publish a post on the subscribed public account to check delivery. MuseKnock forwards the Post ID, URL, and up to 4,000 characters of text for new posts. MCP filters use `post_create` and `post_delete`. Repeated deliveries with the same X event ID count once within seven days. If the instance receives a deletion while the original post is queued, it discards the queued text. It also remembers deletions for seven days if they arrive before the post.

## Connect Bluesky

After selecting a Muse chat, enable either or both sources in `.env` and restart. The instance reads the official APIs every five minutes; no public entrance is needed.

| What to receive | `.env` settings | Source in Muse |
| --- | --- | --- |
| One account's new public posts and replies | Set `BLUESKY_DID` to its DID. To find it, replace `bsky.app` with the account's handle in the [profile lookup](https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app) and copy `did`. No login is required. | `bluesky` |
| Notifications for your own Bluesky-hosted account, including mentions, likes and follows | Set `BLUESKY_IDENTIFIER` to your handle. Generate a dedicated app password with direct message access disabled and save it as `BLUESKY_APP_PASSWORD`. [Bluesky app passwords](https://bsky.app/settings/app-passwords) | `bluesky-notifications` |

The first successful poll for each account establishes where to start. To test delivery, wait for that poll, then publish a new post or have someone mention your account. Check the selected side chat after the next poll. Each source reads up to ten entries per poll and continues through a backlog on later runs. Reading notifications leaves their read status unchanged. [Author feed](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/feed/getAuthorFeed.json) · [Account notifications](https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/notification/listNotifications.json)

## Connect Discord

The instance checks one Discord server text channel every five minutes. It starts at the latest message on the first successful check, so existing history is not replayed. Subsequent checks read up to ten new messages per run in chronological order. Normal messages and replies appear in Muse with their author, the first 2,000 characters of text, and attachment names, sizes and media types. For forwarded messages, the notification also includes the original text and attachment metadata. No public entrance is needed. Routing is by addressee: names in the opening line (multiple addressees allowed, e.g. `Shot、Sora、` or `SnowとSoraへ`) notify only those accounts — `Muse Snow` / `Muse Shot` notify only that account, and only a standalone `Muse` notifies the coordinator. Shared-bot posts must end with a signature line (`— Muse <Name>`, coordinator `— Muse`); the sender is never notified, and an unsigned shared-bot post falls back to the coordinator. Posting happens through each Muse's own connector, outside MuseKnock, so MuseKnock cannot record posting message IDs to exclude its own posts — the signature is required. An unaddressed human post goes to the coordinator only (no fan-out to every account); name addressees in the opening line, or address everyone explicitly, to reach more accounts. Edits to already-seen messages do not re-notify.

1. In the Discord Developer Portal, create an application. Open **Bot**, enable **Message Content Intent**, and copy the bot token. Verified apps need approval for this intent. Save the token in `.env` as `DISCORD_BOT_TOKEN`. [Discord message content access](https://docs.discord.com/developers/events/gateway#message-content-intent)
2. Under **Installation**, configure **Guild Install** with the `bot` scope. Open the installation link to add the bot to your server. In the chosen channel’s permissions, grant the bot **View Channel** and **Read Message History**. Everyone whose messages the bot reads there can trigger a notification in the selected Muse chats. [Discord installation guide](https://docs.discord.com/developers/resources/application#installation-context) · [Channel history permissions](https://docs.discord.com/developers/resources/message#get-channel-messages)
3. In Discord, enable **User Settings → Advanced → Developer Mode**. Right-click the channel and choose **Copy Channel ID**. Set `DISCORD_CHANNEL_ID` to the copied ID in `.env` (both values are required). Optionally set `DISCORD_HUMAN_AUTHOR_IDS` to your own Discord author ID (comma-separated for several trusted humans) and `DISCORD_POLL_INTERVAL_SECONDS` (default 300). Restart the instance and wait for the first poll. Send a message and check Muse after the next run. The MCP source is `discord` and the event type is `message`. Changing the channel ID starts a new baseline.

## Optional delivery circuit breaker

To bound automatic posts across all webhooks, pollers and MCP test sends, set `CIRCUIT_BREAKER` in `.env` to a JSON value and restart. For example:

```ini
CIRCUIT_BREAKER={"enabled":true,"maxAttempts":100,"maxAttemptsPerSource":50,"suppressReturns":true}
```

- `maxAttemptsPerSource` limits how many attempts one source can use between resets. The default is half of `maxAttempts`, rounded down, with a minimum of 1. In the example, once Discord starts its 50th attempt, the instance suppresses pending and new Discord notifications. Other sources can still use the remaining global budget. Choose a positive integer below the global limit to leave capacity for other sources. An equal limit lets one source use the entire budget.
- `maxAttempts` limits attempts across all sources (default 100). Each attempt, including a retry, counts toward both limits. Once the last global attempt starts, the instance suppresses pending and new notifications for every source. Changes to either limit take effect at the next reset.
- With `suppressReturns` enabled (default), a relay can pass the original MuseKnock receipt ID in the `X-MuseKnock-Parent` header on `/v1/hooks/custom`. A recognized return is suppressed without spending an attempt. Sources that omit the header still share the total budget.
- Omit the value or use `{"enabled":false}` to detach the middleware. Reattaching it resumes its saved budget. Invalid settings pause delivery and polling, preserve queued notifications, and return HTTP 503 for incoming notifications until the settings are corrected. Use the read-only MCP tool `get_delivery_breaker` to read the remaining global budget (`remaining`) and the number of attempts used by each source (`sourceAttempts`).

When either limit is reached, fix the source of the loop before resetting the budgets. Use a separate operator-controlled MCP client connected to `/mcp` with the optional `MCP_RECOVERY_TOKEN` from `.env`. Generate a distinct token and keep it outside Muse. Read the current generation with `get_delivery_breaker`, then call `rearm_delivery_breaker` with that number as `expectedGeneration`. Recovery resets the global budget and every source budget after any in-flight attempt finishes. Previously suppressed notifications stay suppressed.

## Change the destination

Ask the admin connector to create a settings link. Open it, register another name and session ID, then select that chat as the active destination. The first registration becomes active if there is no destination yet. Switching affects newly accepted notifications. Queued deliveries and retries keep the destination they had when accepted. The settings page manages the primary account; an additional account's destination is the chat registered during its browser setup.

A connector configured with `MCP_TOKEN` can list registered chats and check receipts. The admin connector can issue temporary settings links; configuration changes happen on the browser page. For running the instance day to day, webhook formats, and troubleshooting, see the [operations guide](docs/operations.md).

## History

Earlier versions of MuseKnock ran on Cloudflare Workers with a Durable Object queue. This fork no longer does: the Worker entry point was removed, storage is a local SQLite file, and the server is a plain Node.js process (see `docs/node-multi-account-2026-12-14.ja.md` for the change record, in Japanese). `wrangler.jsonc` remains only as a deprecation stub. Do not follow old deployment instructions for this codebase.
