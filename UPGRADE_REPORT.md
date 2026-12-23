# CineVault Upgrade Report

**Backup Created**: `d:\CODEX\movie_backup_20261219` (62 source files copied before any edits; zero files deleted).

---

## 1. New Features & Where to Find Them in the UI

### Phase 1: Visual Redesign & Theme System
- **Theme System (Dark, AMOLED Black, Light + 8 Accents + Compact Density)** — Topbar **Theme** popover button & **Settings** tab ([ThemeSystem.jsx](file:///d:/CODEX/movie/webapp/src/components/ThemeSystem.jsx), [index.css](file:///d:/CODEX/movie/webapp/src/index.css)). Persisted in `localStorage` (`cinevault_theme_prefs`).
- **Toast Notification System with Undo** — Bottom-right floating stack ([ToastSystem.jsx](file:///d:/CODEX/movie/webapp/src/components/ToastSystem.jsx)).
- **Keyboard Shortcuts Overlay (`?`)** — Press `?` anywhere (outside inputs) or click `⌨️ ?` in Topbar ([ShortcutsModal.jsx](file:///d:/CODEX/movie/webapp/src/components/ShortcutsModal.jsx)). Also supports `Alt+1..9` tab switching and `Esc` close.
- **Rotating Animated Hero Banners** — Dashboard Welcome Hero and Discovery **Featured Spotlight** auto-rotate across top spotlight posters with fade/blur backdrop and indicator dots.
- **Upgraded MovieCard** — Fixed `.poster-badge` long-label overlap (`max-width: 64%`, `ellipsis`, `nowrap`), added hover zoom overlay with rating/year/language/quality chips + quick buttons (**⬇ Get**, **➕ Queue**, **▶ Trailer**, **⭐ Watchlist**, **✓ Watched**), and **Downloaded / Watchlist / Watched** ribbons.
- **Animated Stat Counters & Sparklines** — Dashboard stat cards use `AnimatedNumber` and lightweight SVG `Sparkline` charts ([Sparkline.jsx](file:///d:/CODEX/movie/webapp/src/components/Sparkline.jsx)).
- **Sidebar Enhancements** — Tooltips with keyboard shortcut hints, active tab glow, **Source Health** count badge on Website Links, and a **Mini Now-Downloading Widget** when a download is active.

### Phase 2: Category & Advanced Filter System
- **Reusable Advanced Filter Bar & Presets** ([AdvancedFilterBar.jsx](file:///d:/CODEX/movie/webapp/src/components/AdvancedFilterBar.jsx)) — Added to **Movie Discovery** and **Worldwide & Anime** while keeping all original filters intact:
  - **Quick Filters Row**: `Top Rated`, `New This Month`, `Dubbed`, `4K`, `Hidden Gems`.
  - **Genre Multi-Select (16 Genres)** with **AND / OR** match toggle and live facet counts.
  - **Year Range Slider**, **Min Rating Slider**, **Max Runtime Slider**.
  - **Language Multi-Select**, **Industry Multi-Select**, **Content Type**, **Quality Multi-Select** (`4K`, `1080p`, `720p`, `BluRay`, `HDRip`, `WebRip`, `DVDRip`, `HD`, `CAM`), **Audio Filter** (`Any`, `Single`, `Dual`, `Multi-Audio`), and **Has Subtitles** toggle.
  - **Personal State Filters**: Downloaded / Not Downloaded, Watched / Unwatched / In Progress, In Watchlist, Favourites, Rated by me, Has my notes.
  - **Cast / Director / Studio Autocomplete** (`<datalist>`).
  - **Extra Sort Options**: Rating, Popularity, Recently Added, Runtime, Most Downloaded, Random Shuffle (all original sorts preserved).
  - **Saved Filter Presets**: Save, rename, delete, and one-click apply (stored in SQLite `filter_presets` + `localStorage`).
  - **Per-Tab Filter Memory**: Persisted in `localStorage` (`cinevault_tab_filters`).

### Phase 3: New Features & Tabs
- **A. Wired Existing Backend Features**:
  - **Rename** button (`✏️`) on every Media Library row (`POST /api/rename`).
  - **🔗 Merge Videos** tool card in Studio with multi-file picker and reorder (`POST /api/editor/merge`).
- **B. Smart Watchlist & Collections** ([SmartCollectionsPanel.jsx](file:///d:/CODEX/movie/webapp/src/components/SmartCollectionsPanel.jsx)) — Inside **Watchlist** tab: custom collections, drag-and-drop item reordering, personal star ratings, notes, tags, and priority levels.
- **C. Enhanced Dashboard Analytics** ([DashboardAnalytics.jsx](file:///d:/CODEX/movie/webapp/src/components/DashboardAnalytics.jsx)) — Inside **Dashboard** tab: Watch Time & Activity sparkline, Storage Breakdown by file type, Top Languages & Industries, and **"Because you watched..."** recommendation row.
- **D. New `Calendar` Tab** ([CalendarTab.jsx](file:///d:/CODEX/movie/webapp/src/components/CalendarTab.jsx)) — Monthly release calendar grid with month navigation and Watchlist reminders.
- **E. Library Upgrades** ([LibraryToolsPanel.jsx](file:///d:/CODEX/movie/webapp/src/components/LibraryToolsPanel.jsx)) — Inside **Media Library** tab: `☰ List` / `⊞ Grid` view switcher, multi-select bulk actions (**Move**, **Send to Studio**, **Delete**), and **🔍 Detect Duplicates** scanner.
- **F. Downloader Upgrades** — Inside **Downloader** tab: drag-to-reorder batch URL queue, plus Concurrency, Speed Limit, and Scheduled Start Time controls.
- **H. Studio Upgrades** ([StudioAdvancedPanel.jsx](file:///d:/CODEX/movie/webapp/src/components/StudioAdvancedPanel.jsx)) — Below the original 7 tools: **Merge Videos**, **Crop**, **Rotate & Flip**, **Compress to Target Size**, **GIF Maker**, **Text Watermark**, and **Burn-in Subtitles**.
- **I. New `Settings` Tab** ([SettingsTab.jsx](file:///d:/CODEX/movie/webapp/src/components/SettingsTab.jsx)) — Theme/Accent/Density, server Download Folder, Default Quality/Format, Preferred Language, Keyboard Shortcuts, Clear Browser Cache, and **Export/Import Full JSON Backup**.
- **J. Global Command Palette (`Ctrl+K`)** ([CommandPalette.jsx](file:///d:/CODEX/movie/webapp/src/components/CommandPalette.jsx)) — Search loaded movies, jump to any tab, switch themes, toggle density, or trigger Random Pick.

### Phase 4: Reliability & Cleanup
- **Parked / Dead Stub Detection** — `testWebsiteUrl` in [server/index.js](file:///d:/CODEX/movie/server/index.js) now detects parked domain stubs (`abovedomains.com`, `forsale.min.js`, sedoparking, empty stubs) so the startup `autoHealWebsiteSources(true)` automatically switches to live mirrors.
- **Source Health Badge** — Live `online/total` indicator on the **Website Links** sidebar item and page header (`GET /api/source-health`).
- **Workspace Cleanup** — Moved 21 `server/test_*.js` scripts to `server/tests/` and 6 root `.log` files to `logs/` (no databases or files deleted).
- **Automated Smoke Test** — Added [server/tests/smoke.test.js](file:///d:/CODEX/movie/server/tests/smoke.test.js) and wired `npm test` in [package.json](file:///d:/CODEX/movie/package.json).

---

## 2. New API Endpoints & Database Tables

### Safe SQLite Migrations ([server/db.js](file:///d:/CODEX/movie/server/db.js))
- `filter_presets` (`id, name, tab, filters_json, created_at`)
- `collections` (`id, name, description, color, created_at`)
- `collection_items` (`id, collection_id, movie_key, title, year, poster, page_url, position, created_at`)
- `movie_user_meta` (`movie_key, title, rating, notes, tags, watched, favourite, priority, updated_at`)
- `app_settings` (`key, value, updated_at`)
- Additive columns on `watchlist`: `priority`, `rating`, `notes`, `tags`, `position` (via safe `ALTER TABLE`).

### New Backend Endpoints ([server/index.js](file:///d:/CODEX/movie/server/index.js))
- `GET/POST /api/filter-presets`, `PUT/DELETE /api/filter-presets/:id`
- `GET/POST /api/collections`, `DELETE /api/collections/:id`, `POST /api/collections/:id/items`, `DELETE /api/collections/:id/items/:movieKey`, `PUT /api/collections/:id/reorder`
- `GET/POST /api/movie-meta`, `PUT /api/watchlist/update`
- `POST /api/files/move`, `GET /api/files/duplicates`
- `POST /api/editor/crop`, `rotate`, `compress`, `gif`, `watermark`, `burn-subtitles`
- `GET/POST /api/settings`, `GET /api/backup/export`, `POST /api/backup/import`
- `GET /api/source-health`

---

## 3. Original Features Regression Checklist
- [x] All 9 original tabs preserved (`Dashboard`, `Movie Discovery`, `Worldwide & Anime`, `Watchlist`, `Website Links`, `Downloader`, `Media Library`, `Studio`, `Activity Log`) + 2 new tabs (`Calendar`, `Settings`)
- [x] All 3 original modals preserved (`VideoModal`, `MovieDetailsModal`, `TrailerModal`)
- [x] All 28 categories, 7 group tabs, source pills, category search, and year checkboxes preserved
- [x] Original `Filters & Sort` panel, Cancel buttons, Trending Now, and Grid/Compact/List views preserved
- [x] All 7 original Studio FFmpeg tools preserved alongside 7 new tools
- [x] All original Downloader controls (URL form, Format, Quality Picker, Stop/Resume/Cancel, Batch Queue) preserved
- [x] All original API endpoints, SQLite tables (`video_links`, `watchlist`, `watch_history`, `subtitles`), and `localStorage` keys preserved
- [x] `npm --prefix webapp run build` and `npm test` pass with zero errors

---

## 4. Deferred Items Completed (Backup: `d:\CODEX\movie_backup_20261219_v2`)

### Item 1: Fallback Poster Duplicate Header Fix
- Updated `PosterWithBackups` in [webapp/src/App.jsx](file:///d:/CODEX/movie/webapp/src/App.jsx) with a `hideInnerHeader` prop so fallback generated posters suppress their duplicate inner industry/year header whenever the outer `.poster-top-row` badge is already rendered (used in `MovieCard` for Grid/Compact views and Worldwide cards).
- Outer badge truncation (`max-width: 64%`, `ellipsis`, `nowrap`) preserved in [webapp/src/index.css](file:///d:/CODEX/movie/webapp/src/index.css).

### Item 2: Server-Enforced Downloader Controls
- **Speed Limit (`--limit-rate` / Turbo HTTP / WebTorrent)** in [server/index.js](file:///d:/CODEX/movie/server/index.js):
  - `parseSpeedLimitBytes` & `formatYtDlpRate` enforce user-configured rate limits across `yt-dlp` (`opts.limitRate`), the 8x Range HTTP downloader (`tryTurboHttpDownload` stream pause/resume throttling across all connections), and `WebTorrent` (`downloadLimit` + `throttleDownload`).
- **Concurrency & Persistent Settings**: `GET/POST /api/download-settings` persists `maxConcurrent` (1–3) and `speedLimit` in SQLite `app_settings` (`download_runtime`) and restores them on startup.
- **Persistent Scheduler**: Added safe SQLite migration `scheduled_downloads` in [server/db.js](file:///d:/CODEX/movie/server/db.js) + `GET/POST /api/download-schedule` and `DELETE /api/download-schedule/:id` + 15-second `processScheduledDownloads()` loop in [server/index.js](file:///d:/CODEX/movie/server/index.js) (survives server restarts, tracks `scheduled → starting → running → completed/failed`).
- **Retry Failed & Completion Alerts**: Added `POST /api/download-retry`, **🔁 Retry Failed** button in Downloader, plus Toast and Browser `Notification` on `download_done`.

### Item 3: Video Player Extras (All Existing Controls Preserved)
- **Subtitle Style Panel** (always visible in `subs` tab, saved per title in `localStorage` `cinevault_vp_prefs_<filePath>`): size (`small`/`medium`/`large`), text color swatches, background opacity slider, edge style (`shadow`/`outline`/`none`), and fine sync offset (`-0.5s`, `-0.1s`, `+0.1s`, `+0.5s`, `Reset`).
- **Remember Audio & Subtitle Language per Title**: Automatically persists and restores `activeAudioTrack` and `activeSubLang` per title.
- **Next-Episode Autoplay**: When a video ends and another episode exists in the same folder, displays a 5-second **Up Next** countdown card with **▶ Play Now** and **✕ Cancel**.
- **Draggable Floating Mini-Player**: Added **🗗 Mini / ⛶ Expand** toggle in the player header; detaches into a draggable bottom-right floating player so playback continues uninterrupted while browsing other tabs.

### Item 4: Incremental Modular Split
- Extracted [server/routes/userDataRoutes.js](file:///d:/CODEX/movie/server/routes/userDataRoutes.js) (presets, collections, movie meta, watchlist update, settings, backup, source health) and [server/routes/studioRoutes.js](file:///d:/CODEX/movie/server/routes/studioRoutes.js) (Crop, Rotate/Flip, Compress, GIF, Watermark, Burn-in Subtitles) from [server/index.js](file:///d:/CODEX/movie/server/index.js).
- Created [webapp/src/pages/CalendarPage.jsx](file:///d:/CODEX/movie/webapp/src/pages/CalendarPage.jsx) and [webapp/src/pages/SettingsPage.jsx](file:///d:/CODEX/movie/webapp/src/pages/SettingsPage.jsx) alongside the modular `webapp/src/components/` suite.

---

## 5. New Features Added (Backup: `d:\CODEX\movie_backup_20261219_v3`)

### Feature 1: Mood-Based Recommendations
- **UI**: New **🎭 Mood** tab ([webapp/src/pages/MoodPage.jsx](file:///d:/CODEX/movie/webapp/src/pages/MoodPage.jsx)) + **🎭 Mood Picks** row on **Dashboard** + **🎭 Mood Engine & Optional AI Picks** section in **Settings**.
- **Backend**: [server/services/moodEngine.js](file:///d:/CODEX/movie/server/services/moodEngine.js) & [server/routes/moodRoutes.js](file:///d:/CODEX/movie/server/routes/moodRoutes.js).
- **Capabilities**: 12 animated mood cards (`Happy`, `Sad`, `Romantic`, `Thrilled`, `Scared`, `Motivated`, `Relaxed`, `Nostalgic`, `Family Time`, `Mind-Bending`, `Action Rush`, `Laugh Out Loud`), Time Available (`Any`, `<90 min`, `~2 hrs`, `Binge Series`), Language multi-select, Who Is Watching (`Alone`, `Partner`, `Family`, `Friends`), **🎲 Surprise Me**, built-in offline scoring engine with **"Why this pick"** on every card, optional masked AI API key (`Gemini` / `OpenAI`, sends only titles/genres, silent fallback with toast), **👎 Not Interested** persistence, and **"Your Mood This Week"** chart.
- **New Tables & Endpoints**: `mood_history`, `mood_dismissed`; `GET /api/mood/profiles`, `POST /api/mood/recommend`, `POST /api/mood/dismiss`, `GET /api/mood/history`.

### Feature 2: LAN Remote Streaming (Same Wi-Fi Only)
- **UI**: **📡 LAN Remote Streaming** panel in **Settings** ([webapp/src/components/RemoteAccessPanel.jsx](file:///d:/CODEX/movie/webapp/src/components/RemoteAccessPanel.jsx)), **📡 Remote Access ON/OFF** sidebar badge, offline scannable QR code ([webapp/src/components/QrCodeSvg.jsx](file:///d:/CODEX/movie/webapp/src/components/QrCodeSvg.jsx)), and standalone mobile/TV player served at `GET /remote`.
- **Backend**: [server/services/remoteService.js](file:///d:/CODEX/movie/server/services/remoteService.js) & [server/routes/remoteRoutes.js](file:///d:/CODEX/movie/server/routes/remoteRoutes.js).
- **Security**:
  - **OFF by default** (`remoteState.enabled = false`). All non-localhost requests return `403` when disabled.
  - Requires a **6-digit PIN** (auto-generated, changeable/regeneratable) with **rate limiting** (5 wrong attempts → 5-minute lockout) to issue a session token.
  - **Read-only / Watch-only enforcement**: `remoteGuardMiddleware` blocks file deletion, renaming, moving, Studio FFmpeg edits, Settings changes, domain/source edits, backup import/export, and download management for non-localhost devices.
  - **Connected Devices & Kick**: Host sees active remote devices and can revoke/kick any session immediately.
  - **No internet exposure**: Zero port forwarding or tunnel code; LAN Wi-Fi only.
  - **Backup Safety**: `/api/backup/export` and frontend export explicitly strip `ai_api_key` and `remote_pin` so secrets are never exported in plain text.
- **Cross-Device Sync & Cast**: Resume positions sync to SQLite `remote_progress` (`GET/POST /api/remote/progress`), and the Remote Player includes audio track switching, speed control, and a **Copy Direct URL** cast-friendly link.
- **New Tables & Endpoints**: `remote_progress`; `GET /remote`, `GET /api/remote/status`, `POST /api/remote/config`, `POST /api/remote/auth`, `POST /api/remote/kick`, `GET/POST /api/remote/progress`.

### Feature 3: LAN Watch Party (WebSockets)
- **UI**: New **🎉 Watch Party** tab ([webapp/src/pages/WatchPartyPage.jsx](file:///d:/CODEX/movie/webapp/src/pages/WatchPartyPage.jsx)) + Guest Join built directly into `/remote`.
- **Backend**: [server/services/watchPartyService.js](file:///d:/CODEX/movie/server/services/watchPartyService.js) (`ws` WebSocket server at `/ws/party`) & [server/routes/watchPartyRoutes.js](file:///d:/CODEX/movie/server/routes/watchPartyRoutes.js).
- **Capabilities**: Host creates a room from any local library video (gets Room Code + Join URL + offline QR code), guests join from `/remote` (requiring LAN PIN auth), synced play/pause/seek with drift correction + **🔄 Sync Me**, optional guest-control toggle, live chat + floating emoji reactions over the video, participants list with **Ready** indicators and Host **Kick**, late-joiner catch-up, host-disconnect promotion, and clean room close.
- **New Endpoints**: `GET /api/party/rooms`, `POST /api/party/create`, `POST /api/party/close`, `WS /ws/party`.

### Command Palette (`Ctrl+K`) Additions
- Added **🎭 Open Mood Picks**, **📡 Enable Remote Access**, and **🎉 Start Watch Party** to [webapp/src/components/CommandPalette.jsx](file:///d:/CODEX/movie/webapp/src/components/CommandPalette.jsx).
