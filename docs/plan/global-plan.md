# OpenMarket global plan

Owner: Victor. Agents implement, PRs merge when CI is green, and Victor reviews afterwards. **This file is what Victor reviews.** Update it in a docs-only PR when the plan changes.
Queue: the pinned "Agent queue" issue, #199. Agents work through it from top to bottom.

## 1. Final goal and definition of done

OpenMarket runs Victor's mother's supermarket day to day, replacing the old system on a **go-live day**.

Done means all of these are true:
- [ ] **Selling:** sales, payments, stock and reports work on the shop machine at 1024×700 and up, with no horizontal scroll and touch-sized controls.
- [ ] **Durable data:** every change is on disk (SQLite, WAL, `synchronous=FULL`), with automatic, verified backups, a tested restore, and an optional copy to a USB folder.
- [ ] **Old data:** the shop's data from the old MySQL system has been imported with the in-app "Importar desde el sistema anterior" flow (dry run, validation report, import through use cases, idempotent, backup first, rollback by restore). The totals match the old system.
- [ ] **VeriFactu plugin:** installed and configured (producer name and NIF are required settings). On every invoice and cancellation it generates, chains and **stores** the registration locally. Sending to the AEAT is **off** and comes later behind a setting.
- [ ] **Release:** a tagged, installable release (`v1.x.0`, installers for the shop's OS) built and smoke-launched by CI.
- [ ] The architecture rules hold (architecture test green), and every change shipped with automated checks (section 4).

## 2. Current state (master `d4b04cf`, plugin `1151f5e`, 8 Dec 2026)

| Area | Done | Missing |
|---|---|---|
| Selling and payments | Vender screen, Cobrar dialog (sizing fixed in #186), Peso dialog, cash, card, Bizum and split payments, receipts, printer settings | Touch targets and steppers (#79). Ticket numbers are never reused, so void and rectify instead (#96). Sequential series (#90) |
| Stock | Stock and min stock on products, low-stock list | Quick stock adding while editing (#97) |
| Reports | Informes with sales per day (long ranges fixed, #182) | Nothing blocking |
| Invoices | `Invoice` aggregate, gap-free series, VAT per line, issuer NIF/name, `InvoiceIssued`/`InvoiceCancelled` | Timestamps without a time zone (#93) |
| Plugins (core) | Folder loader, `register(context)`, durable event bus, secrets in OS storage, status rule in the domain (P1, #188) | Plugins screen P2+ (`docs/design/plans/plugins-screen.md`), receipt slots (#105, #103) |
| VeriFactu plugin | Phases 1–3: manifest, migrations, SHA-256 chain matching the AEAT vectors, registration XML stored inside the sale transaction | Producer settings (plugin #10), QR and receipt block (#4), settings validation (#5), local-only e2e (#6). Sending (#3) is deferred |
| Persistence | Everything already on disk: one SQLite file `<userData>/openmarket.sqlite` (`node:sqlite`), images in folders beside it. Nothing is kept only in memory (Redux holds screen state only) | No PRAGMAs (no WAL, no `foreign_keys`, no `busy_timeout`). Ad-hoc `migrate*` functions in `SqliteConnection.js`. **No backups, no restore** |
| Old MySQL data | Not in the repo. MySQL repositories existed from 2017 (#23) and were removed in #35 (Sep 2026). Their queries document the probable old schema (M3) | Importer, synthetic fixtures, cutover |
| Feedback loop | CI: typecheck, unit + architecture + integration tests, Playwright on Electron under xvfb (16 specs), 3-OS packaging + smoke launch, CRAP and duplication reports (report-only), the `Version:` gate, `ci-ok` | Responsive checks on only 2 screens (Cobrar, Informes). No visual regression. No Playwright retries, traces or failure artifacts. No real-data guard. `publish` re-uploads (`--clobber`) to the current release on every master push |
| Domain-event tech debt | Works | #58–#62 (not blocking go-live) |

## 3. Milestones

Agent-sized means one PR that can be verified on its own. ✅ = `agent-ready` issue exists. ☐ = to be written when the milestone before it is nearly done.

### M1: Feedback loop hardening (openMarket)
1. ✅ #189 Guard against real shop data (`.gitignore` + CI check)
2. ✅ #74 E2E reliability: retries, traces, failure artifacts, flaky budget
3. ✅ #174 Layout assertions on every main screen at 1024×700, 1366×768 and 1920×1080
4. ✅ #190 Visual regression baselines for key screens
5. ✅ #191 Publish a release only when the version changes

### M2: Persistence and backups (openMarket)
Approach: keep embedded SQLite (one file, no server for the shop to look after) and make it durable. WAL with `synchronous=FULL` and an integrity check on start. One ordered migration runner. Online `backup()` copies plus images, verified with `integrity_check`, with retention. Backups on startup, daily and before migrations, imports and restores. Restore swaps files on the next start, after a safety copy. Optional copy to a USB folder.
6. ✅ #192 SQLite durability settings and startup integrity check
7. ✅ #193 Ordered migration runner
8. ✅ #194 Backup capability (use case, store, retention, `npm run backup`)
9. ✅ #195 Automatic backups (startup, daily, before migrations)
10. ✅ #196 Restore (use case + CLI, safety copy first)
11. ✅ #197 Ajustes → Copias de seguridad

### M3: Import from the old system (go-live import)
**Real data rule.** The shop's real data (names, NIFs, prices, products, sales) never goes into git, issues, PRs, CI or cloud agents. The importer is built and tested only against a **synthetic** MySQL fixture: schema-only DDL plus generated fake rows, with the first line `-- SYNTHETIC FIXTURE: generated, contains no real shop data`. On go-live day, Victor runs the real import on the shop machine against the live old MySQL. #189 enforces this in CI.

Probable old schema (from the 2017 `Mysql*Repository` queries, to be confirmed):
`category(id, name)` · `product(barcode, name, description, price, base_price, stock, stock_min, status, weighted, category_id)` · `order(id, created_at, total)` · `line(id→order.id, barcode, name, price, quantity)`. Money is probably decimal euros, there's **no VAT**, and there's no ticket series.

1. ☐ Confirm the schema (`needs-victor`). Victor runs `mysqldump --no-data` on the live DB and confirms or corrects the DDL above. Only DDL is shared, never data.
2. ☐ Synthetic fixture generator plus a MySQL 8 service container in CI, seeded from the DDL and fake rows (edge cases: weighted products, zero stock, disabled products, duplicate names, orders with deleted products).
3. ☐ `LegacyShopSource` port plus a read-only `MysqlLegacyShopSource` adapter (`mysql2`, host/port/user/password/database settings, password never stored in plain text).
4. ☐ `PlanLegacyImport` use case, a dry run that writes nothing: counts per entity, rejected rows with reasons (invalid barcode, negative price or stock, unknown category, missing VAT mapping), and old vs new totals per day and month.
5. ☐ `RunLegacyImport` use case:
   - takes a `BEFORE_IMPORT` backup first;
   - imports categories, products, stock and history **through the existing use cases and aggregates**;
   - records an id map (`legacy_import_map`), so re-running only adds or updates what changed (idempotent);
   - rolls back with restore (#196).
6. ☐ Historical sales design (`needs-victor`, architecture). Old orders become read-only history for reports. They must not issue invoices or emit `InvoiceIssued`, so VeriFactu doesn't chain old sales.
7. ☐ In-app flow "Importar desde el sistema anterior" (Ajustes): connection form → dry-run report → confirm → progress → result. Mockup first (`needs-victor`). The packaged app can't run `npm` scripts, so the flow lives in the app; a hidden `--import-legacy` flag is an acceptable first step.
8. ☐ Cutover checklist (`docs/cutover.md`) and a rehearsal on Victor's machine with his old dump (run locally; nothing leaves the machine):
   1. Back up the old MySQL (`mysqldump` to the shop's USB, kept off-repo).
   2. Install the release, then configure the shop profile, issuer and printer.
   3. Dry run, read the report, fix the VAT mapping.
   4. Import (automatic `BEFORE_IMPORT` backup).
   5. Verify product count, stock value and sales totals per month against the old system.
   6. Make a first real sale, print the ticket, check the invoice number.
   7. Check that the VeriFactu chain starts: first registration with no previous hash, stored locally.
   8. Take a manual backup, copy it to USB, and keep the old system read-only for 30 days.

### M4: VeriFactu local-only, end to end (plugin + core)
1. ☐ plugin #10 Producer `NombreRazon` and NIF as required settings, the rest of `SistemaInformatico` hardcoded
2. ☐ plugin: delivery mode setting `local` (default) | `aeat-pruebas` | `aeat`. In `local` mode no durable sender is registered and rows stay `PENDING_SEND`. #3 (sending) waits behind this
3. ☐ plugin #5 Settings validation (certificate only needed when the mode isn't `local`)
4. ☐ core #105 chunk: receipt slot, then plugin #4 QR and receipt block
5. ☐ core: Plugins screen P2 → P5 → P6 (`docs/design/plans/plugins-screen.md`). P3, P4, P7 and P8 come after go-live
6. ☐ plugin: read-only view or export of stored registrations (XML per registration and the chain check) for inspection
7. ☐ core e2e: CI builds the plugin zip, installs it into the packaged app, sells, cancels and checks the chain (rewrites plugin #6 as local-only; AEAT pre-production comes later)

### M5: Remaining POS gaps (by shop impact)
#96 void/rectify instead of delete → #90 ticket series → #93 time zones → #79 touch targets and steppers → #66 one price format → #88 Spanish copy → #97 quick stock adding → #67 fonts → #69 Electron menu → #99 error logs → #58–#62 event debt (after go-live). Each one gets rewritten as `agent-ready` when M4 is nearly done.

### M6: Release and go-live
1. ☐ Release PR (`Version: minor`, the only one), with notes and installers for the shop's OS
2. ☐ Rehearse the cutover on a clean machine or VM with the synthetic fixture, then Victor runs the real cutover (M3 step 8)

## 4. Rules for agents

- **Architecture:** DDD + hexagonal + CQRS as in `AGENTS.md` and the `openmarket-architecture` skill. Every write goes through aggregates and use cases (tests, fixtures, seeds and importers too). No raw SQL inserts, no nulls to make data fit, time from the injected `Clock`. Never add to `KNOWN_VIOLATIONS`.
- **Design:** `openmarket-design` and `pos-layout`, plus `ui-review` before UI PRs. Spanish copy.
- **Ask before deviating:** a change that breaks the architecture or design rules, adds a new UI pattern without a mockup, or adds a runtime dependency gets a question on its issue and the `needs-victor` label, and no PR. Agents skip `needs-victor` issues.
- **Debatable but within the rules:** merge when green, label the PR `arch-review` and add an `## Architecture notes` section (decision, alternatives, why). Victor reviews these in pairing sessions.
- **Feedback loop:** every PR is verified automatically. Unit and architecture tests, integration tests for persistence, Playwright for behaviour, `expectSaneLayout` at 1024×700, 1366×768 and 1920×1080 for any screen it touches, and visual baselines updated on purpose and listed in the PR. Never weaken, skip or delete a test.
- **PR shape:** one issue is one PR, with `Closes #N` and the `om-finish` checklist. The body has **exactly one** `Version:` line: `Version: none` for everything except the final release PR (`Version: minor`). This overrides the "Version: minor" notes in older plans.
- **Real data:** see M3. Never commit, paste or ask for it.
- **Merging:** auto-merge when `ci-ok` is green. Docs-only PRs that change this plan wait for Victor.

## 5. Open questions for Victor (recommended default in bold)

1. **Old system.** Is the live system at the shop the 2017 OpenMarket MySQL build (tables `category`, `product`, `order`, `line`)? **Assume yes. Run `mysqldump --no-data` and confirm or correct the DDL; committing a schema-only DDL is fine.**
2. **MySQL access on the shop machine.** Host, port, MySQL version, and a user? **Default: `localhost:3306` and a read-only user created on cutover day.**
3. **Historical sales.** Import all old orders as read-only history (reports only, no invoices, no VeriFactu), or only products and stock? **History plus catalogue plus stock.**
4. **VAT.** The old data has no VAT. **Assign VAT per category in the dry-run report; products in unmapped categories are rejected, never defaulted.**
5. **Is the shop a company (S.L.) paying Impuesto sobre Sociedades, or an autónoma?** This sets the VeriFactu deadline: **1 Jan 2027** for companies, which is in about 3 weeks, or 1 Jul 2027. **Assume autónoma (1 Jul 2027), but please confirm now.**
6. **Local-only legality.** Storing registrations without sending is fine for development. In production, the law's "NO VERI*FACTU" mode also needs an electronic signature on each record and an event log. **Default: build local-only now, and switch on AEAT sending (VERI*FACTU mode, which has lighter obligations) before go-live. Decide at the end of M4.**
7. **Shop machine OS.** **Assume Windows x64 (NSIS installer).**
8. **Off-machine backups.** **A local copy plus an optional USB folder; no cloud for now.**
9. **Branch protection.** Make `ci-ok` required and enable auto-merge on `master`? **Yes.**
10. **Plugins screen scope.** **Only P2, P5 and P6 before go-live.**
11. **Go-live target.** **Rehearsal after M4, go-live before 1 Jul 2027** (earlier if question 5 says S.L.).
