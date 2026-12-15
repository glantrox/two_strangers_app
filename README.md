# TwoStrangers for macOS

An unofficial client for [TwoStrangers](https://twostrangers.social/). Click the country name to open the searchable dropdown. Choosing a country saves the filter. Click the round arrow on the right to request a match. The two controls merge and show **Verifying** while the service opens. Complete any Cloudflare check below the button. Use the back arrow or Escape in the launcher to cancel. The app continues automatically and shows **Stranger connected** when you can start messaging.

- Use the country picker on the welcome screen or the pin or flag in the toolbar. Scroll the list or search by name or two-letter code. Your choice stays on this Mac. Changes apply immediately while searching and to the next search while chatting.
- **Regions** (globe) and **Interests** (heart) are available before Start and during a session. In Mini Mode, open **More actions**. Both choices stay on this Mac. Changes during an accepted chat apply to the next search.
- **Auto** picks the region for your country, or Global for Any country. Choose a room to override it. Anyone can enter any room, so the app still checks the stranger’s country. After 20 seconds of active searching, the room switches to Global for this search only. Time spent waiting to skip a mismatch counts. Verification, recovery and server waits pause the 20-second timer. Your country, interests and skip count stay in place.
- Choose up to five interests and press **Done**. The site looks for a shared interest first and may then introduce someone else. **Anyone** clears the selection. Shared-interest notices stay out of saved messages.
- The app waits for a different flag to remain stable for 240 ms and for the site to unlock Skip. It checks the flag and button before each click, including confirmation. If the country is missing, the app waits for a late flag. Use **Show chat** to accept just this stranger, **Skip** when available, or **Any country** to clear your country preference.
- The green dot and **online** count show the website’s total across all rooms. A plus sign indicates a lower bound. The count stays hidden until the website supplies it, including in Mini Mode.
- The search timer continues across skips. A new country starts it over. **Stop search** cancels. After 500 consecutive misses, the app disconnects. **Continue** opens a new session for the selected country, resets the counter and may require verification again.
- During search, four small flags drift around the person. A larger flag circles the person and flies away when the filter skips a match. When a chat connects, the person catches the flag, or a globe if the country is unknown. You can type immediately. Reduce Motion keeps the illustration still.
- If the site shows a busy or rapid-skip countdown, the app waits for it to rejoin on its own. For a full server with an explicit Try again button, the app uses that button after about a second. Repeated capacity refusals space out retries to 2, 4, 8 and then 15 seconds. Normal matching and skipping stay at full speed. Stop search cancels pending retries. If the retry control stays unavailable for 10 seconds, you can also choose **Restart search**. Verification and connection errors still need your attention.
- Press Enter or use the arrow inside the message field to send. Scroll up to read earlier messages without being pulled back down, then choose **Jump to latest** to follow new messages. The timer and chat animations respect Reduce Motion.
- Once the Skip countdown ends, use Next or Escape and confirm within three seconds to switch partners. During a rematch countdown, Escape cancels it. Once canceled, press Next or Escape to search again.
- Use the top-right back arrow to end the session and return home.
- When the conversation is readable, the app keeps your draft, disables uncertain actions and checks for the missing controls automatically. If the entire layout disappears or a read times out, it keeps the current view open and retries for up to ten seconds. A status message appears after three seconds. It never repeats a send or skip during recovery. If the problem persists, **Try again** opens a new session.
- If verification fails, pressing the arrow again uses the site’s retry control when available. Otherwise it opens a new session. After 15 seconds, **Reload site** also offers a fresh view. You can keep waiting during a slow check. The app never automatically restarts verification.
- **Open in browser** starts a separate session and ends the desktop search. If failures repeat, turn off any VPN or iCloud Private Relay, compare with Safari on the same network and note any visible error code. A generic failure alone cannot identify whether the widget or the service rejected the check.

## Mini Mode and rematching

During search or a chat, use **⌘⇧M** or the compact-window icon. The window starts at 400 × 520 and stays above other windows until you unpin it. Resize down to 360 × 440. The next compact session remembers your pin and window placement. Expand with the arrows or the same shortcut. Opening history or statistics, returning home, and verification use the regular window.

Open **About TwoStrangers → Smart rematch** to choose automatic rematching independently for filtered chats (on by default) and Any country (off by default). Choose a 1, 3, 5 or 10 second countdown. **Stay** keeps the ended conversation on screen. **Next now** starts searching immediately. The countdown continues in the background. Changing the destination applies its rematch preference. Country mismatches always respect the site’s Skip timer.

## Personal statistics

Use **⌘⇧S** or the chart button in History. Today, 7 days and 30 days use local calendar dates. All shows recorded days since upgrading or resetting. A match is a stranger shown to you. A conversation needs at least one message. Duration includes time connected before the first message and is assigned to the day the match began. Average search includes time waiting for capacity and excludes verification and paused searches. Acceptance is matches divided by matches plus confirmed automatic skips.

Hover over a bar to see the date and conversation count. The brightest blue marks the busiest days. Countries shows the five most frequent locations by match count. Use the pause button in **Time chatting** to stop the moving chat bubbles. The motion also pauses when the window loses focus and respects Reduce Motion.

The app records encrypted daily totals and country counts on this Mac, starting with version 0.2. It never imports old chats into statistics. It stores no message text or chat IDs in statistics. About lets you disable recording or explicitly allow it when chat history is off. Deleting a chat keeps these totals. Choose **Reset statistics** to erase all periods, or select the reset option when clearing history.

## Notifications

While TwoStrangers is in the background, minimized or hidden, it notifies you when a stranger connects, sends a message, or leaves, and when a search pauses after 500 skips. Nothing is shown while the window is in front. Messages that arrive within five seconds are combined into one notification. On macOS, each accepted match plays the [Skype Call Answer clip](https://www.myinstants.com/en/instant/skype-for-linux-call-answer-31939/) once, even in the foreground. The bundled clip plays locally. Turning off Notifications mutes it. Manual skips, automatic skips and messages are silent. The app turns off the embedded site’s own chime so it can filter matches before playing a sound. Background matches and pauses bounce the Dock icon (or flash the Windows taskbar). Pauses use the default system sound. A badge counts what you missed (a dot on Windows) and clears when you return.

Notifications show only the country by default. Turn on **Show message text** in About to include the latest message. That text can appear on your lock screen or during screen sharing. Turn off **Notifications** to stop them entirely. Focus modes and Do Not Disturb apply to system notifications. The match sound uses app audio. The first notification may ask for permission in System Settings → Notifications.

The notification code works on macOS, Windows and Linux. The rest of the app currently runs only on macOS. Platform notes:

- **macOS:** `npm run tauri dev` sends notifications as Terminal. The built app uses its own name.
- **Windows:** toasts carry the app's name only from an installed build (NSIS or MSI). Unpackaged builds appear as PowerShell.
- **Linux:** a notification daemon is required. The badge appears only in launchers that support it.

## Website data

The chat uses a separate WebKit data store kept only in memory. Cookies and site storage last until you quit the app, so every chat session in one run shares them. Cloudflare's own cookies are the one exception. After a check passes and when a chat closes, they are saved in the encrypted history database and put back the next time the app opens, so Cloudflare can recognise you. No other website storage persists. Changing the website address or using **About TwoStrangers → Clear Website Data** wipes this data immediately, including the saved Cloudflare cookies, and also removes the persistent website profile left by earlier versions. Your saved chats and regular browser are not affected.

To make Start faster, the site begins loading in the background when you point at, focus or open the Start controls. Nothing is shown and no search starts until you press Start. An unused preload closes after 90 seconds. The site, and Cloudflare, can see that connection even if you never press Start. The chat view identifies itself as the Safari version installed on this Mac, because it runs the same system WebKit.

The site asks Cloudflare Turnstile for a new verification every time you start a session, so a check still appears after Start, Continue or Try again. Keeping Cloudflare's cookies for the whole run can let the check pass on its own more often. **Next** stays in the same session and does not verify again.

WebKit blocks Cloudflare Insights analytics and the Fontshare requests observed on the site. Verification remains available. Drafts stay in the launcher until Send. The service can still receive your connection information, sent messages and matching activity. The wrapper cannot control remote logs or provide end-to-end encryption. Opening the site in an external browser uses that browser’s own protections.

### Website compatibility

Open **About TwoStrangers → Website compatibility** from the home screen to review the last session. **Check compatibility** opens a temporary view of the current home page and checks Start without requesting a match. It replaces the previous report. Chat-only components show **Not observed** until a session uses them.

The client looks for known controls, then checks labels, structure and previously identified regions. Ambiguous controls stay disabled. A country search with an unreadable flag or banner waits until the site identifies the country. Choose **Show chat** to see the current match without changing the filter. Major changes to the website may still require an app update.

**Copy diagnostics** copies the site origin, timestamp, check type and component detection results. If a read failed, the report also shows the last interruption, affected controls, retry count and outcome, even if the controls are recognized again. The report stays in memory until replaced or the app quits. It contains no messages, drafts, page text, cookies or verification tokens.

### Website changes

The default address is now `https://twostrangers.social/`. On startup, the app replaces the retired Pages address in saved website settings. It removes obsolete cookies for the old host before restoring website data. Saved chats and preferences stay on this Mac.

If the original address stops loading, the app checks for a permanent HTTPS redirect. You can also use **Check website address** in About. A candidate must be a different HTTPS origin with a root URL, standard port and public address. Confirm only addresses you trust. The app checks the destination in a temporary view before saving it. Use **Return to** in About to undo a change. A redirect and a matching page layout do not prove ownership. If the site disappears without redirecting, the app cannot discover its replacement.

## History

Press **⌘S** or use the sidebar button to see your saved chats. Search by country or message. Past chats open read-only. Your current chat stays connected and keeps its draft while you browse. A blue dot marks incoming messages. Choose **Return to live chat** to reply.

Use the star or **⌘D** to bookmark a saved chat, including an active chat after the first message is saved. Filter by **Bookmarks** in History. Use the pencil or right-click a saved chat to rename it. Search includes titles, countries and messages. Clearing a title restores the country label. Removing a star retains the name. Deleting the chat removes its bookmark and title.

Turn off **Save chat history** in About to stop recording new chats. Already saved chats stay until you delete them. Select a past chat and use the **…** menu to delete it, or choose **Clear history** to delete all saved messages. Clearing history leaves the current conversation on screen. Only new messages are saved afterward.

## Development

Use macOS 14 or newer with Xcode command line tools, Rust (1.89 or newer), Perl, make and Node.js 24. The first build compiles SQLCipher and vendored OpenSSL.

```sh
npm ci
npm run tauri dev
```

- Run `npm run check` to check Svelte and TypeScript.
- Run `npm run tauri build` for an ad hoc signed local build in `src-tauri/target/release/bundle/macos/`.
- Run `npm run dev` to preview the launcher. The live chat needs the native WebView.
- Run `node tests/notify.mjs` to test notification events and combining without a browser.
- With the preview running, run `npm test` in a second terminal. The tests use a local service fixture in headless Brave. Set `CHROME_PATH` to use another Chromium executable. No matches or messages go to the live service.
- To benchmark the production UI, run `npm run build` and `npx vite preview --port 1420 --strictPort` with the dev server stopped. Run `node tests/performance.mjs` in another terminal. Compare three runs under the same display and power settings. The synthetic workload reports browser frame intervals, input-to-frame delay, layout work and heap size. Check native WebKit separately for display performance.
- With the preview running, use `cargo run --manifest-path src-tauri/Cargo.toml --example private_check` to test ephemeral storage and content blocking in native WebKit against the local fixture.
- To check the live website separately, run `cargo run --manifest-path src-tauri/Cargo.toml --example private_check -- --live`. This opens the public site in a fresh WebKit view, presses Start and closes when the verification panel appears. It does not send messages.
- Run `cargo run --manifest-path src-tauri/Cargo.toml --example mini_check` to check native window resizing, pinning and restoration with an isolated blank window.
- Run `cargo test --manifest-path src-tauri/Cargo.toml` to test migration, history storage, domain validation and session ownership with disposable data.

## Design and privacy

Svelte renders the launcher and conversation. The input and buttons use the [Liquid Glass UI](https://liquidglass.onemorethink.dev/llms.txt) React components installed by shadcn. Keep the registry files in `src/components/liquid-glass/` unchanged.

A separate WebView runs the service. Only its verification slot is displayed. The hidden chat uses an independent 850 × 620 viewport so the responsive site keeps its country banner visible. The launcher supplies the selected region and interests before Start, then uses the site’s own controls for updates. The local launcher passes submitted messages and skips to the site's existing controls. A DOM observer tracks changes. The launcher reads plain text, message direction, typing and connection state through a restricted set of Tauri commands. The website has no native command permissions. The launcher keeps the last 32 state transitions in memory for the active session, including verification stage, delay status, time and any six-digit error code displayed by the host page. Diagnostics exclude messages, cookies, verification tokens and raw error text.

With history enabled, the launcher stores nonempty accepted chats in a SQLCipher database at `~/Library/Application Support/dev.twostrangers.desktop/history.sqlite3`. A random encryption key lives in the macOS Keychain. The database includes text, direction, timestamps, IDs, country labels, custom titles and bookmarks. Saved chats never expire. They stay until you delete them. The app does not save drafts, skipped chats or verification data.

On first launch the new version migrates existing plaintext history via an encrypted export and checks its integrity and row counts before replacement. Keep the Keychain entry and allow access if macOS prompts. Losing the key can make the encrypted history unrecoverable. If access or migration fails, the app reports unavailable history and does not write plaintext. A legacy database may still be unencrypted until migration succeeds. Existing backups are unaffected. Quit earlier versions before opening the new build.
