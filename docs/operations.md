# Operate and customize MuseKnock

**English** · [日本語](operations.ja.md) · [简体中文](operations.zh-CN.md)

MuseKnock runs as one Node.js process on a device you control. Configuration lives in `.env` (loaded with `node --env-file=.env`, mode `600`) and takes effect on restart. State — the notification queue, pairings, encrypted credentials, polling checkpoints — lives in one SQLite file (`./museknock.db` by default, `MUSEKNOCK_DB` to override). The server listens on `127.0.0.1:8787` by default (`HOST` / `PORT`); there is no public entrance unless you put your own tunnel or reverse proxy in front of it. See the [quick start](../README.md#quick-start) for first-time setup, including multiple accounts.

## Run it day to day

- Start: `npm run build` once after updating the code, then `npm start`. For development without building, `npm run dev` runs the TypeScript sources directly.
- Keep it running with your device's service manager (systemd, launchd, Termux services, …) and restart it after editing `.env` or updating code. Polling (Discord/Bluesky) runs every five minutes and the delivery watchdog every minute while the process is up; if the device sleeps or the process stops, notifications wait in the queue and polling resumes from its checkpoint.
- Back up `.env` (especially `CREDENTIAL_ENCRYPTION_KEY`) in your password manager and the SQLite file with your normal device backup. The database alone is useless without the encryption key, and the key alone cannot recover queued notifications.
- Logs go to stdout/stderr. They include stage names and status codes for setup failures, never secret values.

## Authorize a device

For first-time setup, use the browser setup link from the destination side chat. [Quick start](../README.md#quick-start) A one-time code is offered first when Muse sends one; password entry is the alternative. For an additional account, pass its label as `account` when requesting the link.

**If browser authorization fails**, authorize the instance over Bluetooth.

1. On a Bluetooth-enabled Mac with Node.js 22.12 or later and uv, run `npm ci` and then `npm run pair` from the repository. Enter the instance's public HTTPS URL, its `MCP_ADMIN_TOKEN`, and your Gadget SDK token. You can also open `Pair MuseKnock.command` to use the browser form. The instance must be reachable from the Mac at that URL, so this needs your tunnel or proxy.
2. Enter the Bluetooth address from your iPhone’s **Settings → General → About** in the Mac dialog. In Muse on your iPhone, enable **Settings → Devices → Allow community devices**. Tap **+** and select the `MuseGadget…` name shown on the Mac.
3. After starting the connection on your iPhone, choose **Allow** on the Mac and continue through the community device prompt in Muse.
4. When the Mac confirms that the instance saved the pairing, ask Muse for a settings link, register the destination side chat, and verify a test notification.

The Mac prompts for approval once it matches the connection to the selected iPhone’s Bluetooth bond. If macOS cannot resolve the bond, or to use the original one-time code flow, run `npm run pair -- --no-direct` or clear **Pair directly in Muse and approve on this Mac** in the browser form. Follow the Mac instructions to write the code with a BLE reader such as nRF Connect, then return to Muse.

If you already have a valid pairing for the primary account, you can bootstrap it from `.env`: set its matching `MUSE_NODE_ID`, `MUSE_SDK_TOKEN` and `MUSE_REFRESH_TOKEN` together and restart. Call `begin_muse_pairing` through the admin connector. When it returns `configured`, continue with side chat registration. Additional accounts cannot be bootstrapped this way; authorize them in the browser.

The pairing command gets the node ID from `begin_muse_pairing` and sends the node ID, SDK token and device refresh token to the instance. The instance encrypts them with `CREDENTIAL_ENCRYPTION_KEY`. After authorization, request a settings link from Muse and register the existing side chat in your browser.

When the instance imports credentials from the authorization command, it refreshes them with Muse before activating them. For a saved pairing, `begin_muse_pairing` reports the last refresh result. `unverified` means the instance has yet to confirm the credentials. `verified` means a refresh succeeded. `rejected` means Muse refused the credentials.

## Trace a notification

Ask Muse to check the delivery status for the receipt ID. You can also repeat the original webhook with the same `Idempotency-Key` before setting up the connector. With several accounts, each account gets its own copy and receipt; `get_delivery_status` reports which account a receipt belongs to.

| State | What it means |
| --- | --- |
| `queued` | Waiting for a delivery attempt. Check the saved pairing, device authorization, and VM lease. If Muse returns HTTP 429 for the post, the instance keeps the body and retries within the delivery budget and expiry window. |
| `sending` | The instance has claimed this event and is connecting or posting. |
| `sent` | Muse acknowledged the post. Open the side chat selected when the instance accepted the notification. |
| `suppressed` | The instance stopped delivery. A source rule, a retracted message, or the circuit breaker can suppress a queued event. `message_retracted` means Slack or X deleted the message, or LINE withdrew it, before delivery. For a breaker decision, check the receipt's `reason`. `source_open` means this source reached its limit. `circuit_open` means the combined attempt count reached the global limit. The instance checks that the chat exists immediately before posting. A `side_chat_missing` receipt means Muse returned 404. Select an existing chat on the settings page to resume new deliveries. Previously suppressed notifications stay suppressed. |
| `expired` | The notification waited for one hour after receipt. Its delivery window has closed. |
| `unknown` | The instance could not confirm the outcome after a possible send, or the two-minute delivery authorization expired. Check the side chat before sending another notification. |

If a delivery fails before submission, other chats can still receive notifications while that delivery waits for a retry. If the post may already have reached Muse, the instance records `unknown` and leaves the decision to you. This avoids duplicating a post when its acknowledgement is lost. [Gadget SDK chat transport](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/src/musegadget/link_client.py)

Each receipt keeps its device pairing, VM and session ID. If you change the pairing or VM configuration, restore it before expiry to resume waiting deliveries. Register the destination on the settings page for each new pairing.

## Recover the credential encryption key

The instance encrypts saved Muse device tokens and Bluesky sessions with AES-256-GCM. Keep `CREDENTIAL_ENCRYPTION_KEY` in your password manager and use the same key for this instance forever. If `get_setup_status` reports `credentialStorageReady: false`, check `.env` and restore the original value from your backup, then restart. A replacement key cannot open records encrypted with the lost key. If the original key is unavailable, stop the instance, move the old database file aside, start with a fresh database and a new key, and perform the initial setup again for every account.

## Renew device authorization

To replace a revoked primary pairing, either reset it (`POST /v1/setup/reset`, see the README) and request a new browser setup link, or open the pairing page for the same instance URL and select **Replace existing pairing**, then register the side chat again. Existing senders and connectors keep their URLs. Pending deliveries retain their original pairing. If you configured the three Muse bootstrap values in `.env`, correct an incorrect SDK token there and restart. To switch from those values to a new pairing, first check that the instance can open its saved credentials, then remove all three together, restart and run the replacement. For a terminal session, run `npm run pair -- --replace`.

An additional account whose pairing was revoked is reauthorized by requesting a browser setup link for its label after its stored pairing is cleared; other accounts keep working meanwhile. There is no per-account reset endpoint yet, so if `create_browser_setup_link` reports the account as already paired, wait for a per-account reauthorization procedure or ask for help before editing the database by hand.

The instance uses the standard device API at `api.muse.ai` and the encrypted Link gateway at `hatch.metaaivm.com`. If `MUSE_VM_ID` is set, registration searches only that VM. Check that the device has a lease for it. Otherwise, registration checks the default VM first, if there is one, then searches the other leased VMs until it finds the chat. When you select a registered name, the instance checks the VM saved for that name. To search again for a chat, register the same name and session ID on the settings page. Changing `MUSE_VM_ID` switches to a separate set of chat registrations. It does not move existing registrations. [Gadget SDK device API](https://github.com/facebookincubator/muse-gadget-sdk/blob/e17081a45941415d483642dbe21c2a2e6ef85a13/linux/src/musegadget/muse_api.py)

## Send a webhook

Send `POST /v1/hooks/custom` to your public instance URL with `HOOK_TOKEN` as the Bearer token. Use `custom` as the source name when changing pause and filter rules on the settings page.

| Input | Behavior |
| --- | --- |
| `application/json` or a `+json` subtype | Checks JSON syntax and delivers the original text, preserving integer values and whitespace. |
| `text/plain` or no Content-Type | Delivers the text as received. |
| `application/x-www-form-urlencoded` | Converts fields to an array of name/value pairs to preserve repeated field names. |
| `X-Event-Type` | Event type used by filters. Defaults to `notification`. Source names and event types are 1 to 64 characters. Start with a lowercase ASCII letter or digit. Subsequent characters can also include `_` and `-`. |
| `Idempotency-Key` | Unique event identifier within a source. Use up to 128 printable ASCII characters, excluding spaces. Omit the key to treat each POST as a new event. |

The request body and the decoded text may each be up to 32 KiB. Include only the information you intend to send to Muse. The instance records each account's active destination when accepting each new event, and fans out to all configured accounts.

The built-in service endpoints accept request bodies up to 512 KiB. Each resulting notification can contain up to 32 KiB of text. They reply in the format the service expects. On the settings page, use the source name from the URL (for example, `telegram`) and the event type (for example, `edited_message`) to pause or filter notifications. [Service setup](../README.md#connect-a-service-directly)

Each source can submit 10 new events per rolling 60 seconds. Excess requests receive HTTP `429` and `Retry-After: 60`. Across all sources, the store authorizes up to three delivery attempts per rolling 60 seconds, one at a time. Retries count toward this limit. Receipt lookup and deduplication cover seven days from receipt. The next store operation applies expiry and removes old history. The limits are defined in `src/store.ts`.

## MCP tools

Connect to `/mcp` on your public instance URL (or `http://127.0.0.1:8787/mcp` from the device itself) with a Bearer token. `MCP_ADMIN_TOKEN` gives the admin role, `MCP_TOKEN` read-only, `MCP_RECOVERY_TOKEN` the breaker-recovery role. Unauthenticated requests get `401`.

| Tool | Arguments and result | Access |
| --- | --- | --- |
| `begin_muse_pairing` | Optional `account`, `replace`. Returns the node ID and private sign-in steps, or the last verification result for a saved pairing. The authorization command uses `replace: true` to request replacement. | Admin |
| `create_browser_setup_link` | `sessionId` (destination side chat ID), optional `account` label (omit for the primary account). Issues a one-use Gadget authorization link valid for ten minutes. Reset an already paired account first. | Admin |
| `create_settings_link` | Returns a one-use link to `/v1/setup/settings`. Open it in a browser to register or select chats (primary account) and change source rules. The link and browser session expire after ten minutes. | Admin |
| `get_setup_status` | Returns `deviceConfigured`, `credentialStorageReady`, `active`, `ready`, and a per-account `accounts` summary from local configuration. An invalid `CIRCUIT_BREAKER` setting returns `ready: false` and `reason: invalid_circuit_breaker`. | Read |
| `send_test_notification` | `requestId` (UUID), optional `account` (omit to test all accounts). Enqueues a fixed test notification for the active chat of each targeted account and returns its receipt. The source is `museknock-test` and the event type is `test`. | Admin |
| `list_side_chats` | Optional `account`. Lists locally registered names and session IDs, and identifies the active destination, per account. | Read |
| `list_sources` | No arguments. Lists sources with receipt history or delivery rules. | Read |
| `get_delivery_status` | `id` (receipt ID). Returns delivery metadata, including the account, without the event body. | Read |
| `get_delivery_breaker` | Returns the global budget and attempts used by each source. | Read |
| `rearm_delivery_breaker` | `expectedGeneration`. Resets both budgets once a limit is reached and all in-flight sends finish. | Recovery |

The settings link is a temporary capability. Keep it private, open it only on your instance URL, and submit changes yourself in the browser. The page requires a same-origin form submission and uses an HTTP-only cookie after you open the link. Registration names are case-sensitive, with 1 to 64 characters after trimming. Start with a Unicode letter or number. You may then use letters, numbers, combining marks, spaces, periods, underscores, and hyphens. Session IDs are case-sensitive and accept 1–64 ASCII letters, digits or hyphens. Registration and selection verify that the session exists on Muse before changing the destination. Use the ID of the existing side chat. An authenticated notification returns HTTP `503` until the instance can load the pairing and has an active destination.

To rotate webhook or MCP tokens, update the corresponding values in `.env`, restart the instance, and update the sender or connector that uses each token. If your Telegram webhook secret was also used as an MCP or custom webhook token, rotate both to independent values and register the new Telegram secret with `setWebhook`.

## Optional CLI setup

With Node.js 22.12 or later, run `npm ci` and `npm run setup` in this repository to generate local tokens in `.env` (mode `600`, existing values preserved). Add `MUSE_SDK_TOKEN` and any additional accounts yourself, build, and start the instance. Use the original encryption key for an existing instance: `npm run setup` never replaces a value that is already set.
