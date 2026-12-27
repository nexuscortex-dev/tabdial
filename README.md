# Tabdial

A local-first speed dial and tab workspace for the new tab page of Chrome, Edge and Firefox: organize your sites in groups and nested folders, turn open tab clutter into local task cards to free RAM, and stream cited AI briefs across a whole group (free BYOK, or 100 free cloud credits, no subscription).

[Chrome](https://chromewebstore.google.com/detail/kdhebfdpijficfppoogjafaopboflpce?utm_source=github&utm_campaign=readme) ·
[Edge](https://microsoftedge.microsoft.com/addons/detail/igaobiimdandbanlllpdehklfkljahde) ·
[Firefox](https://addons.mozilla.org/firefox/addon/tabdial/?utm_source=github&utm_campaign=readme) ·
[Site & 15s demo video](https://nexuscortex.dev/tabdial/) ·
[Privacy policy](https://nexuscortex.dev/tabdial/privacy/) ·
[中文](#中文)

| Living Workspace (local task cards) | Cited AI brief ([watch 15s demo →](https://nexuscortex.dev/tabdial/whatsnew/v2-en.mp4)) |
|---|---|
| ![Tabdial Living Workspace — open tabs grouped into local task cards with one-click tuck-away and 15s lossless restore](https://nexuscortex.dev/tabdial/guide/workspace.webp) | [![Tabdial AI Brief — cited comparison table with hoverable source previews across a group of pages](https://nexuscortex.dev/tabdial/whatsnew/v2-en-poster.webp)](https://nexuscortex.dev/tabdial/whatsnew/v2-en.mp4) |

> **Watch the 15-second demo:** [v2-en.mp4](https://nexuscortex.dev/tabdial/whatsnew/v2-en.mp4) · **Speed dial view:** [home.webp](https://nexuscortex.dev/tabdial/guide/home.webp)

## Key engineering choices

- **Zero build step, zero runtime dependencies.** `src/` is the extension exactly as the stores receive it: plain ES-module JavaScript — no bundler, no minifier, no third-party libraries. Every store release since 0.4.1 is tagged here (`v1.2.0`), so what changed between two versions is a `git diff` between two tags.
- **Zero required host permissions + live Permissions Center.** Tabdial never declares required `host_permissions` to read your websites or cookies. Local tab management (`tabs`, `sessions`, `tabGroups`) is optional: asked once, in one browser prompt, the first time you click a tab feature (Living Workspace, the toolbar popup's organize button, the drawer's Tabs tab or Settings › Permissions), then used strictly on your device for Living Workspace, multi-window scope switching, the dockable Open Windows rail, toolbar popup RAM counts and up to 12 local auto-snapshots. The speed dial itself needs no prompt. Secondary browser lists (`bookmarks`, `history`, `management`, `notifications`, `topSites`, `identity`) and all website-reading access (`scripting`, `optional_host_permissions`) remain optional and live-manageable in **Settings › Permissions**; by default, AI briefs request only the exact origins of that card's first 15 pages and revoke them immediately in `finally` when extraction finishes (unless you explicitly opt into "Remember page access for AI briefs", off by default and revocable in one click).
- **Offline-first tab clustering + opt-in AI & free BYOK.** Local clustering (`src/stacks.js`) runs offline in 0 ms using native tab groups, GitHub/GitLab repositories, eTLD+1 root domains, and a bundled 469-site category pack (`src/sites/`). AI tab grouping and multi-page AI briefs (`src/workspace.js`, `src/extract.js`, `src/brief.js`) are strictly opt-in and support free BYOK across OpenAI, Anthropic Claude, Google Gemini, OpenRouter, DeepSeek, or custom OpenAI-compatible HTTPS endpoints (API keys stay in `chrome.storage.local` only).
- **No account, no ads, no subscription.** Unlimited dials, groups, nested folders, Board view, notes, to-dos, 90 daily local backups, Google Drive backup, WebDAV backup & two-way sync, and E2EE cross-browser sync codes (AES-GCM-256 via HKDF-SHA-256, key never leaves the browser) are free. An optional one-time US$9 Pro unlock (no subscription) adds 2,000 never-expiring cloud AI credits, full AI Sort, scheduled Spaces, Library cleanup fixes, saved tab sessions, custom CSS, and encrypted Teams.

## Checking a store package against this repository

Unpack the package your browser installed and compare it with the tag of the same version.

- **Chrome, Edge:** the package is `src/`. The store adds a `_metadata/` folder and lines of its own to `manifest.json` (Edge: `update_url`).
- **Firefox:** the package is what `npm run zip:firefox` makes: `src/` with a few lines of `manifest.json` changed for Firefox (the script is in `package.json`). Mozilla adds a `META-INF/` folder.

Every other file is the same, byte for byte.

## Running it from source

- **Chrome, Edge:** `chrome://extensions` → Developer mode → Load unpacked → `src/`.
- **Firefox:** `npm run zip:firefox`, then `about:debugging` → This Firefox → Load Temporary Add-on → `build/firefox/manifest.json`.

In Chrome and Edge a copy loaded this way has another extension id, so Google refuses its sign-in for the Drive backup.

## What leaves the browser

Dials, thumbnails and settings are kept in the browser's own storage (`store.js`). There are no ads, analytics or tracking. The code talks to nexuscortex.dev, to Google (for Drive backup and optional Google sign-in unlock), to your own WebDAV server if you connect one, to your configured BYOK AI provider (presets in `brief.js` for OpenAI, Anthropic, Gemini, DeepSeek and OpenRouter, or your own endpoint), to your dials' or task card's sites (in Firefox for site icons; in any browser when you ask for sharper icons, missing thumbnails, broken-link checks, or on-demand AI brief extraction), and to Infinity New Tab's icon servers when you import one of its backups; `grep -rn "https://" src/*.js` lists every hardcoded address.

Without you turning anything on:

| What | Where it goes | Code |
|---|---|---|
| Sync (on unless you turn it off) | The dial list (addresses, titles, groups, folders), the settings for how the page looks (not a background you uploaded), your notes (their text; pictures in them stay on the computer) and your to-dos go into the browser's own sync storage for extensions. None of it reaches nexuscortex.dev. | `sync.js`, `notes.js`, `todos.js` |
| Site icons, in Firefox only | Firefox lends extensions no icon cache, so each dial's site is asked for its `/favicon.ico`. Chrome and Edge use the browser's own icon cache (checking both the saved host and its `www.` twin) and ask nobody. | `siteicons.js` |
| Removing Tabdial | The browser opens a feedback page; its address carries the version number and nothing else. | `background.js` |

Only if you use it:

| What | Where it goes | Code |
|---|---|---|
| Sync code (between browsers) | The dial list, the look, notes (with their pictures), to-dos, Living Workspace task cards (`tabdialStacks`), thumbnails and site icons go to nexuscortex.dev, encrypted with a key made from the code, which never leaves the browser. | `sync.js`, `stacks-sync.js` |
| Teams | A team's groups, their pictures, its name and its members' names go to nexuscortex.dev, encrypted with a key that travels in the invite link's `#` part, which browsers never send to a site. | `team.js` |
| Google Drive backup | One file in your own Google Drive, between the browser and Google. The `drive.file` scope reaches only files Tabdial made. | `drive.js` |
| Sort (paid, with a free preview) | When you click Continue (paid) or Free preview (currently up to 30 dials, 2 previews a week): the hostnames and titles of the dials being sorted (the current group's loose dials, folder dials when opted in, or all personal groups at once; fixed public developer-console names appended from path prefixes only for Google Play Console, Chrome Web Store Developer Dashboard and Firefox Add-on Developer Hub without ids or query params), the target group or folder names with up to 5 of their hostnames (up to 20 targets in a free preview; plus preset category names when you have only one group or check the option to suggest new groups/folders), and a random purchase id (made then if there is none yet) go to nexuscortex.dev, which passes the site names, titles and group/folder or category names (never the purchase id) to an AI service (TypeSafe). For free previews the site keeps only a 7-day count of previews for that id, and stores or logs no dial addresses or titles. In Firefox, Continue asks for `browsingActivity`, and Free preview asks for both `browsingActivity` and `authenticationInfo`. | `sort.js`, `pay.js` |
| Weather (off until you turn it on) | The town name you type, then the picked place's coordinates, go to nexuscortex.dev, which asks OpenStreetMap (Nominatim) and MET Norway. In Firefox only after you allow location information. | `weather.js` |
| Photo of the day (a background you can pick) | Once a day a request for Wikimedia Commons' Picture of the Day goes to nexuscortex.dev; nothing about you goes with it. | `daily.js` |
| Built-in background photos (7 non-default photos) | The default photo (`lake`) and all eight swatch thumbnails are packaged; picking one of the other seven downloads it once from nexuscortex.dev (`/tabdial/wallpapers/<id>.webp`) with nothing about you sent, and keeps it in IndexedDB. | `photos.js` |
| Moving backgrounds (a background you can pick) | Picking one of the six clips downloads it once from nexuscortex.dev (`/tabdial/live/<name>.webm`); nothing about you goes with the request, and the browser keeps it. A video of your own stays on the computer: it is not synced, backed up or exported. | `live.js` |
| The unlock | A random purchase id (made the first time you open the payment page, enter a license key, sign in with Google to unlock, or try Sort's free preview; opening Settings once an id exists—and once a day on new tab open while Pro or a credit pack is active, to reflect refunds; never for free browsers—checks `/api/tabdial/paid`), a license key or, if you unlock by signing in with Google, a Google ID token goes to nexuscortex.dev. The payment itself is on Stripe. | `pay.js`, `newtab.js` |
| Most visited sites | When you click Add your most visited sites (on the first-run new tab, on an empty group, or in Settings): asks for optional `topSites`, reads the list once in your browser to add them as dials, and gives the permission right back. Nothing is sent. | `store.js`, `welcome.js` |
| Jump with browsing history | Read on your computer; it goes nowhere. | `jump.js` |
| The bookmarks and history drawer | The browser's bookmarks and the last week's history, once you click Allow there: read on your computer; they go nowhere. | `newtab.js` |
| Extensions tab (in the drawer) | Lists your other extensions and themes on your computer once you click Allow there (optional `management` permission), so you can switch them on or off, open their options or remove them (Firefox: themes only). Read on your computer; it goes nowhere, and "Stop managing extensions" gives the permission back. | `newtab.js` |
| Importing an Infinity New Tab backup | Each site's icon is fetched once from Infinity's servers, from the links in the backup file, and kept in the dial. Nothing of yours is sent. | `newtab.js` (`fetchIcons`) |
| WebDAV backup or sync | Once you enter a server address and click Connect (allowing that one server's origin): your dials, thumbnails, settings, notes, to-dos and Living Workspace task cards go to that server as a JSON file, daily or as an automatic two-way sync, straight from the browser with the username and password you gave. Nothing goes to nexuscortex.dev. | `webdav.js`, `stacks-sync.js` |
| Capture missing thumbnails | When you click it: each dial without a thumbnail is opened in a small temporary window, like a visit, and pictured; the pictures stay in the browser. Asks for optional access to all sites and gives it back when the batch ends. | `thumbs.js` |
| Get sharper icons & Fetch title/icon | When you click Get sharper icons (and, once you have, when you add a site in Chrome or Edge): each dial's site is asked for its page and one large icon, by the background script and without cookies; the icon is kept in the dial. In the Add/Edit site dialog, clicking "Fetch title & icon" requests only that single site's origin, fetches `<head>` metadata without cookies via the background script, and revokes that origin immediately in `finally`. Nothing goes to nexuscortex.dev. | `hires.js`, `background.js`, `newtab.js` |
| Check broken links (Library cleanup) | When you click Check links in Settings > Your data > Library cleanup: the background script sends no-cookie, no-referrer HEAD (or GET when required) requests directly to each personal dial's URL to flag broken links, discards any response body, and sends nothing to nexuscortex.dev. Uses the same optional access to all sites, given back immediately when the check ends or is stopped. | `cleanup.js`, `background.js` |
| Toolbar button and page menu | "Add page to Tabdial" keeps the address and title of the page you are on and a picture of its visible part (unless you turn the picture off); "Add link to Tabdial" keeps a link's address. Kept in the browser; nothing is sent. | `background.js`, `popup.js` |
| Feedback & ideas (the link beside the Settings title, the item in the toolbar icon's right-click menu, and Send feedback in the rating card) | Only when you click it: opens the feedback page on nexuscortex.dev in a new tab. Its address carries the version number and, from the first two, which one you used (`from=settings` or `from=menu`). What you write on that page, and your email address if you add one, goes to nexuscortex.dev only when you press Send there. | `rating.js`, `newtab.js`, `background.js` |
| Tabs tab, Open Windows rail, Living Workspace & Auto-snapshots | Uses the optional local `tabs`, `tabGroups` and `sessions` permissions (asked once together on your first click of a tab feature) strictly on your computer (never transmitted) to list open tabs across windows, restore recently closed tabs/windows, keep up to 12 local crash-recovery auto-snapshots (`tabdialSnapshots`), match open tabs in Jump (`z`) and Search, group them in place into the browser's own tab groups (also new tabs, with "Auto-group new tabs", off by default), cluster tabs from this window or all windows into local task cards (`tabdialStacks`), and tuck them away with 15s lossless undo (preserving native tab group names, colors and collapsed state). Tabs in private windows are never saved or counted in bulk; inside one, only grouping its own tabs by hand is offered, and a page you add from one by hand is saved like any other. Nothing leaves the browser unless you explicitly run AI features or sync below. | `newtab.js`, `sessions.js`, `snapshots.js`, `stacks.js`, `workspace.js`, `popup-workspace.js`, `jump.js`, `tab-groups.js`, `tab-group-list.js`, `background.js` |
| AI grouping, into task cards or browser tab groups (optional, off by default) | Only when you click "Organize with AI" / "Split with AI" (task cards), "✦ AI" in the toolbar popup or "AI group tabs outside named groups" (tab groups), or turn on "Auto-classify stash with AI" (task cards only), after a one-time transparency confirmation (+ Firefox `browsingActivity` & `authenticationInfo` consent in cloud mode): sends only tab hostnames, titles, existing card or tab-group names, UI language and the random purchase id to nexuscortex.dev or directly to your own BYOK AI endpoint. Cloud AI takes 1 credit per run into task cards, or 1 per window into tab groups (at most 8 windows a run), from the shared cloud AI credit pool. Addresses of tabs the AI looked at and left ungrouped stay in session storage until the browser closes, so they are not sent again. Never sends tabs of private windows, URL paths, query parameters, cookies or page text, and nothing is stored or used for training. | `cluster.js`, `brief.js`, `workspace.js`, `tab-groups.js`, `background.js` |
| AI briefs ("Read this group", on demand) | Only when you click "Read this group" on a task card (after the one-time transparency confirmation + Firefox `browsingActivity`, `websiteContent` & `authenticationInfo` consent in cloud mode, or with your own API key): extracts visible article text for up to 15 pages in that single card via no-cookie fetch or exact-origin `scripting`, and by default releases newly granted `scripting` and exact-origin host access in `finally` right after extraction (unless you explicitly opt into "Remember page access for AI briefs", off by default and revocable anytime in Settings › Permissions). Sends titles, URLs and extracted text solely to nexuscortex.dev (10 credits per brief; nothing stored or used for training, only an atomic credit counter in D1) or directly to your configured BYOK endpoint (API key stays in local storage only; non-CORS endpoints such as DeepSeek/localhost/Custom ask only for their own origin). | `extract.js`, `brief.js`, `workspace.js`, `permissions-center.js` |
| What's New demo videos | Lazy-loaded only when you open the What's New preview dialog. Makes a plain GET to `/tabdial/whatsnew/v2-<lang>.*` on nexuscortex.dev (`en`, `zh`, `ru`, `ja`, `de`; English for other languages) with no identifiers or cookies, showing the packaged English still offline. | `whatsnew.js` |
| To-do reminders | A to-do with a due time: at that time the browser shows a notification with its text, once you allowed notifications at "Add a time". Nothing is sent. | `background.js`, `todos.js` |

The [privacy policy](https://nexuscortex.dev/tabdial/privacy/) says what the site keeps of each.

**Permissions.** `manifest.json` declares zero required `host_permissions` and no content scripts. Required `permissions` cover storage and the speed dial (`storage`, `unlimitedStorage`, `favicon` on Chrome/Edge, `activeTab`, `alarms`, `search`, `contextMenus`, `fontSettings` on Chrome/Edge, plus `identity` in the Firefox package). `tabs`, `sessions` and `tabGroups` (asked together in one prompt), `topSites`, `identity` (Chrome, Edge), `history`, `bookmarks`, `management`, `notifications`, and `scripting` are optional: requested only when you click the feature that needs them, and toggleable live in **Settings › Permissions** (`permissions-center.js`). Access to websites (`optional_host_permissions`) is optional too and asked only from a click: one origin for a WebDAV server, a non-CORS BYOK AI endpoint, or single-site "Fetch title & icon" (revoked immediately in `finally`), exact page origins for on-demand AI brief extraction (removed with `scripting` immediately in `finally` by default, unless you explicitly turn on the opt-in "Remember page access for AI briefs" switch, revocable anytime in Settings › Permissions), and all sites for "Capture missing thumbnails", "Get sharper icons" and "Check broken links" (given back when the job ends). (0.11.0 adds `contextMenus`, `tabs`, `sessions` and optional site access; 1.0.0 adds optional `tabGroups` and `scripting`; 1.2.0 moved local `tabs`, `sessions` and `tabGroups` into required `permissions` and added the live Settings › Permissions center; 1.2.4 makes those three optional again, asked once together.)

## What is not here

The server side of nexuscortex.dev (sync codes, teams, Sort, cloud AI briefs & tab grouping, purchases, weather, photo of the day, non-default built-in wallpapers, moving background clips and What's New clips) is not in this repository. What it receives is what the code here sends, and what you type into its own feedback pages.

## License

Copyright © 2026 NEXUSCORTEX LLC.

The code is free software under the [GNU General Public License, version 3](LICENSE).

Several assets are not covered by it:

- **The name and icon.** "Tabdial" and its icon stand for this project's own releases. A changed version must be published under another name and icon.
- **The bundled website icons** in `src/sites/icons/` are third-party brand marks (collected from each site's own icon or generated from CC0 `simple-icons`) included solely to identify websites offline on the user's speed dial; all trademarks belong to their respective owners and are separate from the GPL-3.0 code.
- **The background photos** in `src/photos/` come from Unsplash under the [Unsplash License](https://unsplash.com/license): [lake](https://unsplash.com/photos/oMneOBYhJxY) by John Lee, [sea](https://unsplash.com/photos/6ArTTluciuA) by Matt Hardy, [fog](https://unsplash.com/photos/KT3WlrL_bsg) by Paul Pastourmatzis, [sunset](https://unsplash.com/photos/twukN12EN7c) by simon, [forest](https://unsplash.com/photos/OYFHT4X5isg) by Dan Otis, [dunes](https://unsplash.com/photos/a2kD4b0KK4s) by Mike Iukhtenko, [aurora](https://unsplash.com/photos/62V7ntlKgL8) by Vincent Guth, [stars](https://unsplash.com/photos/phIFdC6lA4E) by Benjamin Voros.
- **The moving background thumbnails** in `src/live/` are stills from Wikimedia Commons clips, under each clip's own license: [clouds](https://commons.wikimedia.org/wiki/File:Timelapse_Joshua_Tree_Clouds_and_Sunset_Near_West_Entrance.webm) by Joshua Tree National Park (NPS), public domain; [sky](https://commons.wikimedia.org/wiki/File:Wolken_Zeitraffer_-_Clouds_Timelapse_(Royalty_Free)_(Kostenlos)_3840x2160p_30FPS.webm) by FreeSwissVideo, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0); [ocean](https://commons.wikimedia.org/wiki/File:Irminger_waves_without_sound_(OOI).webm) by Ocean Observatories Initiative, public domain; [beach](https://commons.wikimedia.org/wiki/File:Ocean_waves_at_L%C3%A6kjavik_beach,_Iceland.webm) by Alexander Grebenkov, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0); [falls](https://commons.wikimedia.org/wiki/File:Delaneys_Falls.webm) by Psypherium, [CC0](https://creativecommons.org/publicdomain/zero/1.0/); [aurora](https://commons.wikimedia.org/wiki/File:002_Northern_lights_in_the_night_sky_over_M%C3%BDvatn_in_Iceland_Video_by_Giles_Laurent.webm) by Giles Laurent, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0).

## Questions

Open an issue, or write to support@nexuscortex.dev.

---

## 中文

Tabdial 是 Chrome、Edge、Firefox 的本地优先新标签页快速拨号与标签工作区扩展：常用网站按分组与多层文件夹排列，支持一键把打开的标签整理成活桌面任务卡释放内存，并对整组网页按需生成带引用出处的 AI 简报（自带 Key 永久免费，免登录送 100 云端试用点，无订阅）。

**这里有什么。** `src/` 就是上传到商店的扩展本身：普通的 JavaScript，没有构建步骤，没有压缩混淆，没有第三方库。自 0.4.1 起每个上架的版本在这里有一个标签（如 `v1.2.0`），两个版本之间改了什么，对比两个标签就能看到。

**怎么核对商店里的包。** 把浏览器装好的包解开，和同版本的标签对比：

- Chrome、Edge：包就是 `src/`，商店会加一个 `_metadata/` 文件夹，并在 `manifest.json` 里加它自己的几行（Edge 是 `update_url`）。
- Firefox：包是 `npm run zip:firefox` 的产物，即 `src/` 加上 `manifest.json` 里为 Firefox 改的几行（脚本在 `package.json` 里）；Mozilla 会加一个 `META-INF/` 文件夹。

其余文件逐字节相同。

**什么会离开浏览器。** 网站、缩略图和设置都存在浏览器自己的存储里，没有广告、统计或跟踪。

- 不用你打开就会发生的：
  - 同步（默认开，可在设置里关）：网站列表、外观设置（你上传的背景图除外）、笔记（文字；里面的图片留在本机）和待办，存进浏览器自带的扩展同步存储，不经过 nexuscortex.dev。
  - 网站图标（仅 Firefox）：Firefox 不向扩展提供图标缓存，所以会向每个网站请求它的 `/favicon.ico`（`siteicons.js`）；Chrome 和 Edge 直接用浏览器自己的图标缓存（同时查保存的域名和它的 `www.` 对应域名），不对外发请求。
  - 卸载时浏览器打开一个反馈页，地址里只带版本号。
- 你用了才会发生的：
  - 同步码（`sync.js`、`stacks-sync.js`）：列表、外观、笔记（含图片）、待办、活桌面任务卡（`tabdialStacks`）、缩略图和网站图标加密后存到 nexuscortex.dev，密钥由同步码在浏览器里算出，不离开浏览器。
  - 团队：团队的分组、图片、名称和成员名加密后存到 nexuscortex.dev，密钥在邀请链接的 `#` 后面，浏览器不会把这部分发给网站。
  - Google Drive 备份：存到你自己的 Drive，只在浏览器和 Google 之间。
  - 整理（付费解锁，含免费预览；`sort.js`、`pay.js`）：点“继续”（已解锁）或“免费预览”（目前最多 30 个网站，每周 2 次）时，把待整理网站的域名和标题（当前分组文件夹外网站、勾选时的文件夹内网站，或全部个人分组；对 Google Play Console、Chrome Web Store Developer Dashboard、Firefox Add-on Developer Hub 三个公开开发者后台仅按固定公开路径前缀在标题中补充后台名称，绝不传 ID 或查询参数）、目标分组/文件夹名称及最多 5 个域名（只有一个分组或勾选建议新建时还会附上预设分类名），连同随机购买号（若还没有则此时生成），经 nexuscortex.dev 交给 AI 服务（TypeSafe，不传购买号）。网站不存也不记录域名和标题，免费预览只为该购买号保留 7 天的预览次数计数。Firefox 里点“继续”会先请求 `browsingActivity`，点“免费预览”会请求 `browsingActivity` 和 `authenticationInfo`。
  - 天气（默认关）：你输入的城市名、之后选定地点的坐标，发给 nexuscortex.dev，由它去问 OpenStreetMap（Nominatim）和 MET Norway。Firefox 里要你先允许分享位置信息。
  - 每日图片（可选的背景）：每天向 nexuscortex.dev 请求一次维基共享资源的每日图片，不带任何关于你的信息。
  - 内置背景照片（`photos.js`）：默认照片（`lake`）与全部 8 张缩略图随包内置；首次选用其余 7 张照片时，向 nexuscortex.dev 的 `/tabdial/wallpapers/<id>.webp` 发纯 GET 请求下载一次（不带任何关于你的信息）并保存在浏览器 IndexedDB 中。
  - 动态背景（可选的背景）：选中六段视频之一时，从 nexuscortex.dev 下载一次（`/tabdial/live/<名称>.webm`），请求里不带任何关于你的信息，之后存在浏览器里。你自己的视频只留在本机，不同步、不备份、不导出。
  - 解锁（`pay.js`、`newtab.js`）：第一次打开付款页、输入许可密钥、用 Google 登录解锁或试用整理免费预览时，会生成一个随机购买号（有购买号后打开设置会查 `/api/tabdial/paid`；已解锁 Pro 或持有付费点数包的浏览器每天打开新标签页也会复核一次以便响应退款，免费用户零请求）；购买号、许可密钥，或用 Google 登录解锁时的 Google ID token 发给 nexuscortex.dev；付款在 Stripe 上完成。
  - 最常访问的网站（`store.js`、`newtab.js`）：你在首次打开的新标签页、空分组或设置里点“添加最常访问的网站”时，申请可选的 `topSites` 权限，在浏览器里读一次并添加为网站，随即交还权限；什么也不发出去。
  - Jump 读浏览记录：只在本机读，不发出去。
  - 书签和浏览记录抽屉：你在抽屉里点“允许”后，读浏览器的书签和最近一周的浏览记录，只在本机读，不发出去。
  - 抽屉里的“扩展”页签（`newtab.js`）：你在页签里点“允许”后申请可选的 `management` 权限，在本机列出你的其他扩展和主题，方便开关、打开选项或移除（Firefox 仅主题）；只在本机读，不发出去，点“停止管理扩展”即交还权限。
  - 待办提醒：给待办设了截止时间后，到时间浏览器弹出通知（在“加时间”时允许通知）；什么也不发出去。
  - 导入 Infinity 新标签页的备份：按备份文件里的链接，从 Infinity 的服务器取一次每个网站的图标，存进网站卡片；不发送你的任何东西。
  - WebDAV 备份或同步（`webdav.js`、`stacks-sync.js`）：你填了服务器地址并点“连接”（只允许那一台服务器的地址）之后，网站、缩略图、设置、笔记、待办与活桌面任务卡以 JSON 文件的形式直接从浏览器发到你自己的服务器（每天备份，或自动双向同步），用的是你填的用户名和密码；不经过 nexuscortex.dev。
  - 批量截取缺失缩略图（`thumbs.js`）：你点了才开始；在一个小的临时窗口里逐个打开没有缩略图的网站并截图，相当于一次普通访问，截图只留在浏览器里。为此申请可选的“所有网站”访问权限，截完即交还。
  - 获取高清图标与单站标题/图标抓取（`hires.js`、`background.js`、`newtab.js`）：点“获取高清图标”后由后台脚本无 Cookie 向各网站请求页面与大图标并存进网站卡片；在添加/编辑网站弹窗点“获取标题和图标”时仅申请该单一源站权限、无 Cookie 抓取头部标题与图标并在 `finally` 中立即交还；均不经过 nexuscortex.dev。
  - 失效链接检测（`cleanup.js`、`background.js`）：你在“设置 > 你的数据 > 体检与清洗”里点“开始检测链接”才开始；由后台脚本直接向每个个人网站发送不带 Cookie、不带来源页的 HEAD（必要时回退为 GET）请求检测死链并丢弃正文；不经过 nexuscortex.dev。用的是同一个可选的“所有网站”访问权限，测完或停止即交还。
  - 工具栏按钮和网页右键菜单（`background.js`、`popup.js`）：“添加此页”保存当前页面的地址、标题和可见部分的截图（截图可关），“添加链接”只保存链接地址；都存在浏览器里，什么也不发出去。
  - 反馈与建议（设置标题旁的链接、工具栏图标的右键菜单，以及评分卡片里的“发送反馈”；`rating.js`、`newtab.js`、`background.js`）：点了才会在新标签页打开 nexuscortex.dev 的反馈页，地址里带版本号，前两处还带入口名（`from=settings` 或 `from=menu`）。你在那里写的内容和选填的邮箱，点“发送”后才会交给 nexuscortex.dev。
  - 抽屉“标签页”、右侧“已打开标签”窗口栏、活桌面任务卡与自动快照（`newtab.js`、`sessions.js`、`snapshots.js`、`stacks.js`、`workspace.js`、`popup-workspace.js`、`jump.js`、`tab-groups.js`、`tab-group-list.js`、`background.js`）：使用可选的本地 `tabs`、`tabGroups` 与 `sessions` 权限（第一次点标签功能时一次性询问），仅在本机列出多窗口已打开标签、恢复最近关闭标签与整窗、保留最多 12 份本地防丢快照（`tabdialSnapshots`）、在地址栏 `z` 跳转与搜索框匹配已开标签，把打开的标签就地分进浏览器自带的标签组（开启默认关闭的“新开标签自动归组”后包括新开的标签），以及将本窗或全部窗口标签按本地规则整理成任务卡（`tabdialStacks`）并支持收拢释放内存与 15 秒无损撤销；隐身/隐私窗口的标签不会被批量保存或计数，在这类窗口里只能手动给本窗口分标签组，你从里面手动添加的网页和其他网页一样保存；数据绝不离开浏览器（除非你主动触发下方 AI 或同步功能）。
  - 可选 AI 归类，归成任务卡或浏览器标签组（默认关闭；`cluster.js`、`brief.js`、`tab-groups.js`、`background.js`）：仅当你手动点击“AI 智能归类 / AI 拆成任务卡”（任务卡）、工具栏弹窗里的“✦ AI 标签组”或“用 AI 分组未进命名组的标签页”（标签组），或开启“快速暂存自动走 AI”开关（只拆任务卡），并完成一次性透明确认（云端模式下 Firefox 同步请求 `browsingActivity` 与 `authenticationInfo`）后，才把标签域名、标题、现有卡片名或标签组名、界面语言与随机购买号发给 nexuscortex.dev 或直连你的自带 API Key 端点。云端 AI 从共享点数池扣点：归成任务卡每次 1 点，分标签组每个窗口 1 点（一次最多 8 个窗口）。AI 看过但没分组的标签网址只留在会话存储里，关闭浏览器就清掉，用来避免重复发送。绝不发送隐身/隐私窗口的标签、路径、查询参数、Cookie 或正文，且不存储不用于训练。
  - 按需 AI 简报（“读懂这组”；`extract.js`、`brief.js`、`permissions-center.js`）：仅当你点击某张任务卡的“读懂这组”，并在云端模式下完成一次性透明确认（Firefox 同步请求 `browsingActivity`、`websiteContent` 与 `authenticationInfo`）或配置自有 API Key 后，按需提取该卡前 15 页正文（无 Cookie 抓取或精确单域 `scripting`，默认在提取结束后立即于 `finally` 交还新增的 `scripting` 与单域权限，除非你主动开启可选的“记住 AI 简报网页读取权限”开关且随时可在「设置 › 权限」一键撤销），仅发送给 nexuscortex.dev（每次 10 点，不存储正文也不用于训练，仅在 D1 记原子点数）或直连你配置的 BYOK 端点（API Key 仅存本地存储；非 CORS 端点如 DeepSeek / localhost / 自定义仅申请该单一域名权限）。
  - 1.0 新特性演示视频（`whatsnew.js`）：仅在你打开演示弹窗时按需加载；向 nexuscortex.dev 的 `/tabdial/whatsnew/v2-<语言>.*` 发纯 GET 请求（`en`/`zh`/`ru`/`ja`/`de`，其余语言用英文，不带 Cookie 或任何标识），离线或失败时展示随包内置的静态封面图。

网站对每一项保留什么，见[隐私政策](https://nexuscortex.dev/tabdial/zh-cn/privacy/)。

**权限。** `manifest.json` 严守零常驻 `host_permissions`、零内容脚本。必需权限仅涵盖本地存储与速拨本身：`storage`、`unlimitedStorage`、`favicon`（Chrome、Edge）、`activeTab`、`alarms`、`search`、`contextMenus`、`fontSettings`（Chrome、Edge）以及 Firefox 包中的 `identity`。`tabs`、`sessions`、`tabGroups` 自 1.2.4 起重新改为可选，在第一次点标签功能时一次性询问（1.2.0–1.2.3 曾为必需）。`topSites`、`identity`（Chrome、Edge）、`history`、`bookmarks`、`management`、`notifications`、`scripting` 保持可选权限，可在「设置 › 权限」（`permissions-center.js`）实时查看与一键开关。所有网站访问权限（`optional_host_permissions`）也均为按需申请：WebDAV、非 CORS BYOK 端点与单站“获取标题和图标”仅申请该单一源站；AI 简报默认仅申请精确单域并在 `finally` 随 `scripting` 立即交还（除非你主动开启“记住网页读取权限”开关，随时可一键撤销）；批量截缩略图、高清图标与失效链接检测在任务结束后立即交还。（0.11.0 新增 `contextMenus`、`tabs`、`sessions` 和可选网站访问权限；1.0.0 新增可选 `tabGroups` 与 `scripting`；1.2.0 将本地 `tabs`、`sessions`、`tabGroups` 迁入必需权限并新增实时权限中心。）
**这里没有什么。** nexuscortex.dev 的服务端（同步码、团队、Sort、云端 AI 简报与标签归类、购买、天气、每日图片、非默认内置壁纸、动态背景视频与演示视频）不在这个仓库里。它能收到的，就是这里的代码发出去的，以及你在它的反馈页面上填写并发送的内容。

**许可。** 版权归 NEXUSCORTEX LLC 所有，代码以 [GPL-3.0](LICENSE) 发布。以下资源不在其内：“Tabdial”这个名字和图标（改过的版本请换名字和图标再发布）；`src/sites/icons/` 里的内置网站图标为各网站自有品牌标志（取自网站本身或 CC0 的 `simple-icons`），仅用于在用户新标签页离线识别网站，商标归各自权利人所有；`src/photos/` 里的背景照片来自 Unsplash，适用 [Unsplash License](https://unsplash.com/license)；`src/live/` 里的动态背景缩略图截自维基共享资源的视频，各按原视频的许可（公有领域、CC0、CC BY 3.0、CC BY-SA 4.0）；作者见上面的英文部分。
