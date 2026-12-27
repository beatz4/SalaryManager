# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A Korean-language team work-schedule calendar ("근무관리 캘린더"). The whole app is one self-contained file, `main.html`, that runs by double-clicking it (no server). Data lives in a SQLite `.db` file at a location the user picks on their own PC. This is deliberate: do not move data to a server, and there is no login. The one exception is the AI command bar, which sends part of the calendar to the Claude API (see below). There is no linter or test suite.

## Commands

```bash
npm run deploy   # optional: copy main.html to dist/index.html and publish it with src/worker.js on Cloudflare (needs wrangler login)
```

### Editing the page

The app source is a JSON-encoded string on a single line of `main.html`, so extract it, edit it, and write it back (Git Bash; `python` on this machine is just the Microsoft Store stub):

```bash
node -e '
const fs=require("fs"),h=fs.readFileSync("main.html","utf8");
const m=h.match(/<script type="__bundler\/template">\s*([\s\S]*?)\s*<\/script>/);
fs.writeFileSync("template.html",JSON.parse(m[1]))'
```

```bash
node -e '
const fs=require("fs"),h=fs.readFileSync("main.html","utf8");
const s=JSON.stringify(fs.readFileSync("template.html","utf8")).replace(/<\//g,"<\\u002F");
fs.writeFileSync("main.html",h.replace(/(<script type="__bundler\/template">\s*)[\s\S]*?(\s*<\/script>)/,(_,a,b)=>a+s+b))'
```

Every `</` must be written as `<\u002F`: a literal `</script>` in the string would end the script tag early. `template.html` is a temporary working file.

Check rendering with a headless screenshot (use absolute paths):

```bash
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless --disable-gpu --user-data-dir="<temp dir>" --window-size=1440,1100 --virtual-time-budget=8000 --screenshot="<out.png>" "file:///<path>/main.html"
```

Bundle and runtime errors appear in a red box at the bottom of the page (`#__bundler_err`).

## Architecture

`main.html` has three layers:

1. **Bundle loader**: the inline script at the top. It replaces the whole document with the unpacked template, so anything added to the outer HTML is discarded at startup.
2. **`__bundler/manifest`**: gzip+base64 scripts keyed by UUID: React, ReactDOM, `dc-runtime` (generated, do not edit), and sql.js 1.17.0 (`sql-wasm-inline.js`, with the wasm embedded so it works from `file://`).
3. **`__bundler/template`**: the app itself:
   - **Markup** inside `<x-dc>`: HTML with `{{value}}` bindings, `<sc-for list="{{items}}" as="x">` and `<sc-if value="{{cond}}">`. Camel-case attributes are written as `sc-camel-*` (`sc-camel-on-click` is `onClick`). Not JSX.
   - **Logic** in `<script type="text/x-dc" data-dc-script>`: `class Component extends DCLogic`, with React-style `state`/`setState`. `renderVals()` returns every value and handler the markup binds to, so a new `{{name}}` needs a matching key there.

### Data file

- Uses the File System Access API, so only Chromium browsers (Chrome, Edge) work. The file handle is remembered in IndexedDB, per browser and per origin: `file://` and a deployed copy each need the file picked once. Browsers expose only the file name, never its full path.
- On load, `state.phase` becomes `ready` (read automatically), `locked` (the browser requires a click to grant permission again), `none`, or `unsupported`.
- All access goes through `useFile(handle, change)`. It takes a lock, re-reads the file from disk, applies the change, writes the file back, and returns fresh data. Do not keep an open database in memory: a second tab would overwrite newer data.
- `SCHEMA` and `HOLIDAY_SEED` apply only when a new file is created. Changing them does not affect existing users' files; that needs a step in `upgrade()`, tracked by `PRAGMA user_version`. It runs in memory on every read and reaches the file with the next write, so its steps must be deterministic (no random ids). `SCHEMA` is frozen at version 1, and new files go through `upgrade()` too, so add new tables only there. Holidays cover 2026-12-25 and all of 2027.
- Creating a file also imports records left in `localStorage` by the older version (`legacyData()`).

A member can have several records per day: `records[memberId][date]` is a list of `{id, t, in, out, memo}`. `shiftsOf(date, records)` always returns a non-empty list for a day: the saved records, else a single entry for a public holiday, else weekend (`off`), else `none` (미입력, shown blank). Days without a record must not be filled with a default shift.

Hours are always computed per day with `dayMin(list)`, never by adding up records: overlapping time counts once, the break (30 min from 4 h worked, 1 h from 8 h) is deducted once from the daily total, plus a 30-minute dinner break when the day starts by 18:00 and ends after 18:30 (any work type, regardless of meal checkboxes), and gaps between records count toward both breaks. Daily allowances count days, not records. 중식/석식 are per-member flags in `pay_rates` (not per day): a checked meal counts once for each day whose 공장 records meet `factoryMeals()` (lunch: work overlapping 11:30–12:30; dinner: work past 18:30), is paid as 식대 at one company-wide price (`settings`, key `meal_price`), and the checkbox does not affect hours. On weekends and public holidays (`isRestDay()`) the record form also shows 중식/석식 checkboxes, stored in `records.lunch`/`dinner`: a checked meal is paid whatever the member flag or work type (`checkedMeals()`), still at most once per day. An unchecked rest day follows the normal conditions. Lunch on a rest day, checked or not, is paid only when work that day ends at 13:00 or later (`restLunch()`), and the form disables the lunch checkbox otherwise; a checked dinner has no time condition. Ignore the values of these columns on other days; older versions left some there.

Users can choose only 설비, 라인, 출장(숙박), 공장, 반차 and 연차: `SELECTABLE` must match the `<option>` list in the markup. `office` and `remote` stay in `T` only to display older records; `holiday`, `off` and `none` are not selectable.

The "급여 기준 관리" button opens a native `<dialog>` that edits the `pay_rates` table (one row per member, wages in whole won, `NULL` = not entered). Amount fields are driven by the `PAY` map; adding one needs a `PAY` entry, an `upgrade()` step, and an input in the markup. The `terms`, `hourly_wage` and `line_pay` columns are no longer shown but keep what users entered earlier. It also renames and adds members.

"엑셀 다운로드" builds `근무확인표_이름_YYYYMM.xlsx` for the selected member and displayed month. `workSheet()` lays out the sheet and calculates pay; `xlsx()`/`zip()` write the file without a library. Amounts are written as Excel formulas plus a cached value, so change both together. Rules set by the user: work on weekends and public holidays counts only as 휴일근무, and on other days hours beyond 8 count as 야근; both are paid at the 야근수당(시간당) rate. 출장(숙박) is paid per recorded day; 라인 and 공장 are work types with no allowance; 설비 is paid per half day (`equipmentDays()` counts morning and afternoon as 0.5 each, at most 1 day, and the rate is for 0.5 day); 유류비 and 기타수당 are monthly amounts. Shifts never cross midnight.

`state.view` is `month`, `week` or `list`. Month and week share the `cells` markup; week shows the Sunday-to-Saturday week containing `sel` and the arrows move 7 days. List shows one row per day with saved records in the displayed month (`rows`), with one line per member inside it (`people`). `y`/`m` always follow `sel`, so the monthly summary and the Excel export use the month of the selected date in every view.

### AI command bar

The bar fixed to the bottom is a tool-use agent. `runAgent()` calls Claude, runs the tools it picks in the browser with `runTool()` (the data never leaves the PC except as tool results), appends the results and repeats until Claude answers in text, at most `AI_TURNS` calls. On the deployed page `callClaude()` posts to `/api/ai` (`src/worker.js`), which adds the API key, fixes the model and `max_tokens`, and drops any tool with a `type` (server tools that cost extra). The prompt and tools live in `main.html`. The Worker needs two Cloudflare secrets, `ANTHROPIC_API_KEY` and `ACCESS_CODE`. The access code is required because the URL is public and anyone could otherwise spend the key; users enter it once per browser. Opened from `file://` there is no server, so the page calls the Claude API directly with a key the user enters. Keep the model, `max_tokens` and headers in both places in step. Never write keys into the repository.

Tools (`aiTools()`): `get_records`, `get_work_summary`, `calculate_pay`, `check_month`, `search_past_chats`, `propose_changes`. Hours and pay come from `workSheet()`, the same code as the Excel export, so the numbers always match; never let the model do the arithmetic. `calculate_pay` is offered only when the user ticks "AI 급여 계산 허용" (off by default, `localStorage`), because it sends pay amounts to the API. Saved memo text is never sent. Members and records use short ids (`m1`, `r1`) mapped back through `refs`. A new tool needs an entry in `aiTools()`, `TOOL_LABEL` and `runTool()`; throw an `Error` for bad input and Claude gets it as `is_error` and retries.

`propose_changes` only stages changes: `aiSteps()` validates them and rejects the whole plan if any part is invalid. Nothing is saved until the user clicks 적용, and `applyAi()` then writes all steps in one `change()`, refusing if a record changed in the meantime. A new action needs an entry in `propose_changes`, a line in `AI_SYSTEM`, and handling in `aiSteps()` and `applyAi()`. `AI_SYSTEM` also lists the work types, so keep it in line with `SELECTABLE`.

Photos (picked or pasted, up to `AI_IMAGES`) are shrunk to JPEG by `readImage()` and stay attached until the user applies, cancels or removes them, so a follow-up answer still has them.

### Saved AI chats

After each answer `saveChat()` writes the question, answer and proposed changes to `ai_chats` in the DB file (code does this, not the model, so nothing is missed); `applyAi()` sets `applied`. `search_past_chats` searches them by keyword. Only the last 5 exchanges of the current conversation go with every request; older ones are fetched when needed. Conversations with pay are never saved: once `calculate_pay` ran or `MONEY` matched, `talk[].pay` stays set until the conversation is cleared. Photos are not saved. `AI_SYSTEM` tells Claude to re-query numbers from old answers. `stepText()` describes a change without the stored memo text; use it, not `step.text`, for anything sent to Claude or saved.

### Month check

`auditMonth()` finds missing weekdays, invalid or overlapping times, days over 12 h, leave mixed with work, and rest-day work without meal checks. It runs locally without AI. "이 달 점검" checks the displayed month; `dueAudit()` shows a banner on load from the 25th (this month) and until the 7th (last month). `state.audit` holds only the month, so the list updates as records are fixed.

### Testing

`wrangler dev` does not start on this machine (workerd is missing a Windows runtime DLL); `npx wrangler deploy --dry-run` works.

The native file dialogs and permission prompts cannot be driven in headless Edge. Replace `window.showSaveFilePicker`/`showOpenFilePicker` with functions returning handles from `navigator.storage.getDirectory()`, on a page served from localhost.
