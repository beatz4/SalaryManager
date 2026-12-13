# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A Korean-language team work-schedule calendar ("근무관리 캘린더"). The whole app is one self-contained file, `main.html`, that runs by double-clicking it (no server). Data lives in a SQLite `.db` file at a location the user picks on their own PC. This is deliberate: do not move data to a server, and there is no login. There is no linter, test suite, or git repository.

## Commands

```bash
npm run deploy   # optional: copy main.html to dist/index.html and publish it as a static page on Cloudflare (needs wrangler login)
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
- `SCHEMA` and `HOLIDAY_SEED` apply only when a new file is created. Changing them does not affect existing users' files; that needs an upgrade step. Holidays cover 2026-12-25 and all of 2027.
- Creating a file also imports records left in `localStorage` by the older version (`legacyData()`).

`shiftOf(date, records)` decides what a day shows: the saved record, else a public holiday, else weekend (`off`), else `none` (미입력, shown blank). Days without a record must not be filled with a default shift. Shift types in `T` must match the `CHECK` in `SCHEMA`.

The 주/목록 view switch and "+ 일정 추가" are placeholders with no handler.

### Testing

The native file dialogs and permission prompts cannot be driven in headless Edge. Replace `window.showSaveFilePicker`/`showOpenFilePicker` with functions returning handles from `navigator.storage.getDirectory()`, on a page served from localhost.
