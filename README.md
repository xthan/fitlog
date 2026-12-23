# FITLOG

A mobile-first fitness log with a static HTML entry point. No build step is required.

**Live:** https://xthan.github.io/fitlog/

## Features

- 270 exercise presets across 10 groups, search, frequent exercises and custom entries
- 11 measurement modes. Change a default in the library or override one workout in the editor.
- Weekly overview and calendar with one colour per muscle group
- Sleep tracking is hidden. Previous sleep data remains in JSON backups.
- SBD strength PR tracking & volume trends
- Body weight / body fat charts
- Rest timer with 2, 3, 4 and 5 minute presets. A saved deadline restores the correct remaining time after a restart. If the page is closed, the completion message appears on return.
- JSON backup & restore
- Dark mode
- Swipe navigation
- iPhone safe area support

## Tech

The UI uses native CSS and JavaScript in `index.html`. Serve it with the adjacent `vendor/` directory, which includes Chart.js 4.5.1, Hammer.js 2.0.8 and chartjs-plugin-zoom 2.0.1. Their licenses are in `vendor/LICENSES.txt`.

FitLog reads the existing `fitlog_v2_data`, `fitlog_lib_v2`, `fitlog_banner`, `fitlog_editor_draft` and `fitlog_theme` localStorage keys without rewriting them on startup. To update an installed shortcut, keep the same URL and browser profile. Export a JSON backup from the original shortcut before changes. A localhost preview has separate storage.

New presets are combined with existing custom entries in memory. The first edit to the expanded library saves the combined list and sets `fitlog_lib_revision`. Timer state uses the separate `fitlog_rest_timer_v1` key. The timer is local to the device and is excluded from backups.

Old records retain their stored values. Non-lifting activities are excluded from lifting volume. For pull-ups and other weighted bodyweight exercises, enter only the extra load, with zero for bodyweight alone.

## Run Locally

Run in this directory and open <http://127.0.0.1:8090/index.html>.

```bash
python3 -m http.server 8090 --bind 127.0.0.1
```

### Storage regression checks

With the server running, use Node.js and Playwright to test isolated browser contexts populated with synthetic legacy records.

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/storage.cjs
```

## License

MIT &copy; 2024-2026 Xintong Han
