# Tabdial

A speed dial for the new tab page of Chrome, Edge and Firefox: your sites as a grid of thumbnails, in groups and folders.

[Chrome](https://chromewebstore.google.com/detail/kdhebfdpijficfppoogjafaopboflpce) ·
[Edge](https://microsoftedge.microsoft.com/addons/detail/igaobiimdandbanlllpdehklfkljahde) ·
[Firefox](https://addons.mozilla.org/firefox/addon/tabdial/) ·
[Site and guide](https://nexuscortex.dev/tabdial/) ·
[Privacy policy](https://nexuscortex.dev/tabdial/privacy/) ·
[中文](#中文)

## What is here

`src/` is the extension as the stores get it: plain JavaScript, no build step, no minifier, no libraries. Each version sent to the stores has a tag here (`v0.4.1`), so what changed between two versions is a `git diff` between two tags.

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

Dials, thumbnails and settings are kept in the browser's own storage (`store.js`). There are no ads, analytics or tracking. The code talks to nexuscortex.dev, to Google (only for the Drive backup), to your own WebDAV server if you connect one, to your dials' own sites (in Firefox for their icons; in any browser when you ask for sharper icons or for missing thumbnails), and to Infinity New Tab's icon servers when you import one of its backups; `grep -rn "https://" src/*.js` lists every address.

Without you turning anything on:

| What | Where it goes | Code |
|---|---|---|
| Sync (on unless you turn it off) | The dial list (addresses, titles, groups, folders), the settings for how the page looks (not a background you uploaded), your notes (their text; pictures in them stay on the computer) and your to-dos go into the browser's own sync storage for extensions. None of it reaches nexuscortex.dev. | `sync.js`, `notes.js`, `todos.js` |
| Site icons, in Firefox only | Firefox lends extensions no icon cache, so each dial's site is asked for its `/favicon.ico`. Chrome and Edge use the browser's own icon cache (checking both the saved host and its `www.` twin) and ask nobody. | `siteicons.js` |
| Removing Tabdial | The browser opens a feedback page; its address carries the version number and nothing else. | `background.js` |

Only if you use it:

| What | Where it goes | Code |
|---|---|---|
| Sync code (between browsers) | The dial list, the look, notes (with their pictures), to-dos, thumbnails and site icons go to nexuscortex.dev, encrypted with a key made from the code, which never leaves the browser. | `sync.js` |
| Teams | A team's groups, their pictures, its name and its members' names go to nexuscortex.dev, encrypted with a key that travels in the invite link's `#` part, which browsers never send to a site. | `team.js` |
| Google Drive backup | One file in your own Google Drive, between the browser and Google. The `drive.file` scope reaches only files Tabdial made. | `drive.js` |
| Sort (paid, with a free preview) | When you click Continue (paid) or Free preview (currently up to 30 dials, 2 previews a week): the hostnames and titles of the dials being sorted (the current group's loose dials, folder dials when opted in, or all personal groups at once; fixed public developer-console names appended from path prefixes only for Google Play Console, Chrome Web Store Developer Dashboard and Firefox Add-on Developer Hub without ids or query params), the target group or folder names with up to 5 of their hostnames (up to 20 targets in a free preview; plus preset category names when you have only one group or check the option to suggest new groups/folders), and a random purchase id (made then if there is none yet) go to nexuscortex.dev, which passes the site names, titles and group/folder or category names (never the purchase id) to an AI service (TypeSafe). For free previews the site keeps only a 7-day count of previews for that id, and stores or logs no dial addresses or titles. In Firefox, Continue asks for `browsingActivity`, and Free preview asks for both `browsingActivity` and `authenticationInfo`. | `sort.js`, `pay.js` |
| Weather (off until you turn it on) | The town name you type, then the picked place's coordinates, go to nexuscortex.dev, which asks OpenStreetMap (Nominatim) and MET Norway. In Firefox only after you allow location information. | `weather.js` |
| Photo of the day (a background you can pick) | Once a day a request for Wikimedia Commons' Picture of the Day goes to nexuscortex.dev; nothing about you goes with it. | `daily.js` |
| Moving backgrounds (a background you can pick) | Picking one of the six clips downloads it once from nexuscortex.dev (`/tabdial/live/<name>.webm`); nothing about you goes with the request, and the browser keeps it. A video of your own stays on the computer: it is not synced, backed up or exported. | `live.js` |
| The unlock | A random purchase id (made the first time you open the payment page, enter a license key, sign in with Google to unlock, or try Sort's free preview; opening Settings once an id exists checks `/api/tabdial/paid`), a license key or, if you unlock by signing in with Google, a Google ID token goes to nexuscortex.dev. The payment itself is on Stripe. | `pay.js` |
| Most visited sites | When you click Add your most visited sites (on the install page, on an empty group, or in Settings): asks for optional `topSites`, reads the list once in your browser to add them as dials, and gives the permission right back. Nothing is sent. | `store.js`, `welcome.js` |
| Jump with browsing history | Read on your computer; it goes nowhere. | `jump.js` |
| The bookmarks and history drawer | The browser's bookmarks and the last week's history, once you click Allow there: read on your computer; they go nowhere. | `newtab.js` |
| Extensions tab (in the drawer) | Lists your other extensions and themes on your computer once you click Allow there (optional `management` permission), so you can switch them on or off, open their options or remove them (Firefox: themes only). Read on your computer; it goes nowhere, and "Stop managing extensions" gives the permission back. | `newtab.js` |
| Importing an Infinity New Tab backup | Each site's icon is fetched once from Infinity's servers, from the links in the backup file, and kept in the dial. Nothing of yours is sent. | `newtab.js` (`fetchIcons`) |
| WebDAV backup or sync | Once you enter a server address and click Connect (allowing that one server's origin): your dials, thumbnails, settings, notes and to-dos go to that server as a JSON file, daily or as an automatic two-way sync, straight from the browser with the username and password you gave. Nothing goes to nexuscortex.dev. | `webdav.js` |
| Capture missing thumbnails | When you click it: each dial without a thumbnail is opened in a small temporary window, like a visit, and pictured; the pictures stay in the browser. Asks for optional access to all sites and gives it back when the batch ends. | `thumbs.js` |
| Get sharper icons | When you click it (and, once you have, when you add a site in Chrome or Edge): each dial's site is asked for its page and one large icon, by the background script and without cookies; the icon is kept in the dial. Nothing goes to nexuscortex.dev. Uses the same optional access to all sites, given back when the job ends. | `hires.js`, `background.js` |
| Check broken links (Library cleanup) | When you click Check links in Settings > Your data > Library cleanup: the background script sends no-cookie, no-referrer HEAD (or GET when required) requests directly to each personal dial's URL to flag broken links, discards any response body, and sends nothing to nexuscortex.dev. Uses the same optional access to all sites, given back immediately when the check ends or is stopped. | `cleanup.js`, `background.js` |
| Toolbar button and page menu | "Add page to Tabdial" keeps the address and title of the page you are on and a picture of its visible part (unless you turn the picture off); "Add link to Tabdial" keeps a link's address. Kept in the browser; nothing is sent. | `background.js`, `popup.js` |
| Tabs tab (in the drawer) | Lists the window's open tabs and recently closed ones on your computer once you click Allow there (optional `tabs` and `sessions`), and lets you save the window's web tabs as a group or as a named local session. Read on your computer; it goes nowhere. | `newtab.js`, `sessions.js` |
| To-do reminders | A to-do with a due time: at that time the browser shows a notification with its text, once you allowed notifications at "Add a time". Nothing is sent. | `background.js`, `todos.js` |

The [privacy policy](https://nexuscortex.dev/tabdial/privacy/) says what the site keeps of each.

**Permissions.** `manifest.json` asks at install only for what asks you nothing: `storage`, `unlimitedStorage`, `favicon` (Chrome, Edge), `activeTab`, `alarms`, `search`, `contextMenus` (the "Add page to Tabdial" and "Add link to Tabdial" menu rows) and `fontSettings` (Chrome, Edge: the list of installed fonts for Settings > Appearance > Font; Tabdial changes no font setting). `topSites`, `identity`, `history`, `bookmarks`, `management`, `notifications`, `tabs` and `sessions` are optional: requested only when you click the feature that needs them, and given back as soon as it finishes or when you turn it off. Access to websites is optional too and asked only from a click: one origin for the WebDAV server you connect (kept until you disconnect), and all sites for "Capture missing thumbnails", "Get sharper icons" and "Check broken links" (given back when the job ends). (0.11.0 adds `contextMenus`, `tabs`, `sessions` and the optional site access.)
## What is not here

The server side of nexuscortex.dev (sync codes, teams, Sort, purchases, weather, photo of the day, the moving background clips) is not in this repository. What it receives is what the code here sends.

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

Tabdial 是 Chrome、Edge、Firefox 的新标签页扩展：把常用网站排成带缩略图的网格，可以分组、建文件夹。

**这里有什么。** `src/` 就是上传到商店的扩展本身：普通的 JavaScript，没有构建步骤，没有压缩混淆，没有第三方库。每个上架的版本在这里有一个标签（如 `v0.4.1`），两个版本之间改了什么，对比两个标签就能看到。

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
  - 同步码：列表、外观、笔记（含图片）、待办、缩略图和网站图标加密后存到 nexuscortex.dev，密钥由同步码在浏览器里算出，不离开浏览器。
  - 团队：团队的分组、图片、名称和成员名加密后存到 nexuscortex.dev，密钥在邀请链接的 `#` 后面，浏览器不会把这部分发给网站。
  - Google Drive 备份：存到你自己的 Drive，只在浏览器和 Google 之间。
  - 整理（付费解锁，含免费预览；`sort.js`、`pay.js`）：点“继续”（已解锁）或“免费预览”（目前最多 30 个网站，每周 2 次）时，把待整理网站的域名和标题（当前分组文件夹外网站、勾选时的文件夹内网站，或全部个人分组；对 Google Play Console、Chrome Web Store Developer Dashboard、Firefox Add-on Developer Hub 三个公开开发者后台仅按固定公开路径前缀在标题中补充后台名称，绝不传 ID 或查询参数）、目标分组/文件夹名称及最多 5 个域名（只有一个分组或勾选建议新建时还会附上预设分类名），连同随机购买号（若还没有则此时生成），经 nexuscortex.dev 交给 AI 服务（TypeSafe，不传购买号）。网站不存也不记录域名和标题，免费预览只为该购买号保留 7 天的预览次数计数。Firefox 里点“继续”会先请求 `browsingActivity`，点“免费预览”会请求 `browsingActivity` 和 `authenticationInfo`。
  - 天气（默认关）：你输入的城市名、之后选定地点的坐标，发给 nexuscortex.dev，由它去问 OpenStreetMap（Nominatim）和 MET Norway。Firefox 里要你先允许分享位置信息。
  - 每日图片（可选的背景）：每天向 nexuscortex.dev 请求一次维基共享资源的每日图片，不带任何关于你的信息。
  - 动态背景（可选的背景）：选中六段视频之一时，从 nexuscortex.dev 下载一次（`/tabdial/live/<名称>.webm`），请求里不带任何关于你的信息，之后存在浏览器里。你自己的视频只留在本机，不同步、不备份、不导出。
  - 解锁（`pay.js`）：第一次打开付款页、输入许可密钥、用 Google 登录解锁或试用整理免费预览时，会生成一个随机购买号（有购买号后打开设置会查 `/api/tabdial/paid`）；购买号、许可密钥，或用 Google 登录解锁时的 Google ID token 发给 nexuscortex.dev；付款在 Stripe 上完成。
  - 最常访问的网站（`store.js`、`welcome.js`）：你在安装页、空分组或设置里点“添加最常访问的网站”时，申请可选的 `topSites` 权限，在浏览器里读一次并添加为网站，随即交还权限；什么也不发出去。
  - Jump 读浏览记录：只在本机读，不发出去。
  - 书签和浏览记录抽屉：你在抽屉里点“允许”后，读浏览器的书签和最近一周的浏览记录，只在本机读，不发出去。
  - 抽屉里的“扩展”页签（`newtab.js`）：你在页签里点“允许”后申请可选的 `management` 权限，在本机列出你的其他扩展和主题，方便开关、打开选项或移除（Firefox 仅主题）；只在本机读，不发出去，点“停止管理扩展”即交还权限。
  - 待办提醒：给待办设了截止时间后，到时间浏览器弹出通知（在“加时间”时允许通知）；什么也不发出去。
  - 导入 Infinity 新标签页的备份：按备份文件里的链接，从 Infinity 的服务器取一次每个网站的图标，存进网站卡片；不发送你的任何东西。
  - WebDAV 备份或同步（`webdav.js`）：你填了服务器地址并点“连接”（只允许那一台服务器的地址）之后，网站、缩略图、设置、笔记和待办以 JSON 文件的形式直接从浏览器发到你自己的服务器（每天备份，或自动双向同步），用的是你填的用户名和密码；不经过 nexuscortex.dev。
  - 批量截取缺失缩略图（`thumbs.js`）：你点了才开始；在一个小的临时窗口里逐个打开没有缩略图的网站并截图，相当于一次普通访问，截图只留在浏览器里。为此申请可选的“所有网站”访问权限，截完即交还。
  - 获取高清图标（`hires.js`、`background.js`）：你点了才开始（用过一次后，在 Chrome、Edge 里新增网站时也会取那一个）；由后台脚本向每个网站请求它的页面和一个大图标，不带 Cookie，图标存进该网站；不经过 nexuscortex.dev。用的是同一个可选的“所有网站”访问权限，取完即交还。
  - 失效链接检测（`cleanup.js`、`background.js`）：你在“设置 > 你的数据 > 体检与清洗”里点“开始检测链接”才开始；由后台脚本直接向每个个人网站发送不带 Cookie、不带来源页的 HEAD（必要时回退为 GET）请求检测死链并丢弃正文；不经过 nexuscortex.dev。用的是同一个可选的“所有网站”访问权限，测完或停止即交还。
  - 工具栏按钮和网页右键菜单（`background.js`、`popup.js`）：“添加此页”保存当前页面的地址、标题和可见部分的截图（截图可关），“添加链接”只保存链接地址；都存在浏览器里，什么也不发出去。
  - 抽屉里的“标签页”页签（`newtab.js`、`sessions.js`）：你点“允许”后申请可选的 `tabs` 和 `sessions` 权限，在本机列出当前窗口打开的和最近关闭的标签页，并支持将当前窗口网页存为分组或本地已保存会话；只在本机读，不发出去。

网站对每一项保留什么，见[隐私政策](https://nexuscortex.dev/tabdial/zh-cn/privacy/)。

**权限。** 安装时只要不需要你确认的权限：`storage`、`unlimitedStorage`、`favicon`（Chrome、Edge）、`activeTab`、`alarms`、`search`、`contextMenus`（网页右键菜单里的“添加到 Tabdial”）和 `fontSettings`（Chrome、Edge：为“设置 > 外观 > 字体”列出电脑上装的字体，不改任何字体设置）。`topSites`、`identity`、`history`、`bookmarks`、`management`、`notifications`、`tabs`、`sessions` 是可选权限：只在你点到需要它的功能时才申请，用完或关掉功能就交还。访问网站的权限也是可选的，只在点击时申请：连接 WebDAV 时只申请那一台服务器的地址（断开连接即交还），“批量截取缺失缩略图”、“获取高清图标”和“失效链接检测”申请所有网站（任务结束即交还）。（0.11.0 新增 `contextMenus`、`tabs`、`sessions` 和可选的网站访问权限。）
**这里没有什么。** nexuscortex.dev 的服务端（同步码、团队、Sort、购买、天气、每日图片、动态背景视频）不在这个仓库里。它能收到的，就是这里的代码发出去的。

**许可。** 版权归 NEXUSCORTEX LLC 所有，代码以 [GPL-3.0](LICENSE) 发布。以下资源不在其内：“Tabdial”这个名字和图标（改过的版本请换名字和图标再发布）；`src/sites/icons/` 里的内置网站图标为各网站自有品牌标志（取自网站本身或 CC0 的 `simple-icons`），仅用于在用户新标签页离线识别网站，商标归各自权利人所有；`src/photos/` 里的背景照片来自 Unsplash，适用 [Unsplash License](https://unsplash.com/license)；`src/live/` 里的动态背景缩略图截自维基共享资源的视频，各按原视频的许可（公有领域、CC0、CC BY 3.0、CC BY-SA 4.0）；作者见上面的英文部分。
