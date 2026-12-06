# Changelog

Upgrades keep your data: run the install commands again (README, "Verify,
update, and remove"). Each release is checked in CI by starting the previous
release on fresh data and this one on the same data.

## 0.1.1

### New
- **Daily database backups.** A consistent snapshot of the database,
  `config.toml` and `custom.css` every day in `backups/` in the data folder,
  the last seven kept. `hobnail backup` makes one now. Settings › Data
  collection shows the last backup; a failed one appears in Needs attention.
  Configure or switch off under `[backup]` (docs/configuration.md); restore
  steps are in docs/install.md. (#25)
- **Guided setup** has four named steps, offers the apps Hobnail already
  detected, and saves sign-in details when you press Continue. (#19)

### Fixed
- The server no longer stops on malformed input it does not control: an odd
  Prowlarr "blocked until" time, an RSS date with an unexpected time zone or
  year, or a huge duration in `config.toml` (now a config error). (#22)
- A clean stop empties SQLite's write-ahead log, so a stopped server's
  `hobnail.db` holds every write on its own. (#25)
- Board editor: removing the last tile of a section keeps keyboard focus on
  the section's Add item. (#24)
- Phones: touch areas no longer overlap the control next to them in the
  log pane header, the board editor and Containers at a glance. (#24)
- Without Docker, the Containers page and Needs attention explain it once
  and calmly instead of showing errors. (#19)
- The native installer works on servers whose `/tmp` is mounted `noexec`.
  (#17)

### Project
- CI runs the browser checks and an upgrade check from the previous release
  on every app change (#21), audits crates and npm packages for advisories
  and licenses every week, and CodeQL scans the shipped code (#20).
- `scripts/perf-ab.sh` and `web/e2e/waterfall.mjs` compare two builds' page
  loads side by side; findings in docs/measurements.md. (#23)

## 0.1.0

First release: boards, containers, logs, host metrics, history, alerts,
accounts, multi-arch image and native install.
