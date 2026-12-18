# Backups

The shop keeps one SQLite file, `openmarket.sqlite`, and image folders beside it. A backup is a consistent copy of that file plus those folders. Plugin tables in the same file, such as `verifactu_registration`, are included because the copy is the whole file.

Automatic copies, restore, and the settings screen are separate work. This document is the folder layout and the retention rule.

## Where they live

On Linux the shop data directory is `~/.config/OpenMarket` (Electron's user-data path after the app name is `OpenMarket`). `--openmarket-user-data=<dir>` or `OPENMARKET_USER_DATA` points the app, and `npm run backup`, somewhere else.

```
<userData>/openmarket.sqlite
<userData>/product-images/...
<userData>/category-images/...
<userData>/backups/<yyyyMMdd-HHmmss>-<reason>/
  openmarket.sqlite
  manifest.json
  product-images/...
  category-images/...
```

`<yyyyMMdd-HHmmss>` is the shop clock's local time (Europe/Madrid when the shop has no other zone). `createdAt` in the manifest is the UTC instant from that same clock.

`<reason>` is one of:

| Reason | When it is used |
| --- | --- |
| `MANUAL` | `npm run backup`, and later the settings screen |
| `STARTUP` | A later startup trigger |
| `DAILY` | A later daily trigger |
| `BEFORE_MIGRATION` | A later copy before schema migrations |
| `BEFORE_IMPORT` | A later copy before an external data load |
| `BEFORE_RESTORE` | A later copy before a restore |

The database file is written with SQLite's online `backup()` API while the app is running. Rows that are committed are in the copy. A write that has not committed is not.

## manifest.json

| Field | Meaning |
| --- | --- |
| `id` | The folder name |
| `createdAt` | UTC instant |
| `reason` | One of the reasons above |
| `appVersion` | Application version (`OPENMARKET_VERSION`, or `package.json` for the CLI) |
| `schemaVersion` | How many rows are in `schema_migration` |
| `schemaMigrations` | Those migration names, sorted |
| `size` | Bytes of `openmarket.sqlite` and the copied images. The manifest itself is not included |
| `files` | Relative path, sha256, and byte size of each copied file |

`schemaVersion` is a count because the ordered migration runner is not part of this change and `PRAGMA user_version` is not used. The names in `schemaMigrations` say which migrations had been recorded.

`verify` opens `openmarket.sqlite` read-only and requires `PRAGMA integrity_check` to return a single `ok`. A copy that fails that check is deleted so retention cannot keep it.

A folder with no `manifest.json` is an unfinished copy. Listing backups skips it.

## Retention

After a backup is verified, `retention(backups, now)` returns the ones to delete. A backup is kept when any of these is true:

- It is one of the 7 newest `DAILY` or `STARTUP` backups. Those two reasons share one quota.
- It is the newest `DAILY` or `STARTUP` backup in its ISO week, and that week is the week of `now` or one of the 7 weeks before it (8 weeks in all). Weeks start on Monday, in UTC, because the function only receives UTC instants.
- Its reason is `MANUAL`. Manual copies are kept with no age limit.
- Its reason is `BEFORE_MIGRATION`, `BEFORE_IMPORT`, or `BEFORE_RESTORE`, and it is at most 180 days old (180 × 24 hours). A copy taken at exactly that age is kept.

Anything else is deleted, including a reason this version does not know.

## Command

```bash
npm run backup
```

That runs `CreateBackup` with reason `MANUAL` against the same user-data directory as `npm run dev`. The line it prints names the folder id, the size, and the backups directory.
