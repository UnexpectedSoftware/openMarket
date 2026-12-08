# OpenMarket global plan

Owner: the maintainer. Agents implement, PRs merge when CI is green, and the maintainer reviews afterwards. **This file is what the maintainer reviews.** Update it in a docs-only PR when the plan changes.
Queue: the pinned "Agent queue" issue, #199. Agents work through it from top to bottom.

**Scope: greenfield-only.** This public repository builds OpenMarket from scratch and never contains migration or data-import code for an earlier system, that system's database schema, or handling of its data. The go-live data import is handled in a private companion repository in the UnexpectedSoftware org, outside this plan's scope.

## 1. Final goal and definition of done

OpenMarket runs the production shop day to day, starting from a **go-live day**.

Done means all of these are true:
- [ ] **Selling:** sales, payments, stock and reports work on the shop machine at 1024×700 and up, with no horizontal scroll and touch-sized controls.
- [ ] **Durable data:** every change is on disk (SQLite, WAL, `synchronous=FULL`), with automatic, verified backups, a tested restore, and an optional copy to a USB folder.
- [ ] **VeriFactu plugin:** installed and configured (producer name and NIF are required settings). On every invoice and cancellation it generates, chains and **stores** the registration locally. Sending to the AEAT is **off** and comes later behind a setting.
- [ ] **Release:** a tagged, installable release (`v1.x.0`) built and smoke-launched by CI. For go-live, the Linux x64 `.deb` is the primary installer and the `.AppImage` the fallback, and both pass the old-Ubuntu smoke launch (see "Old Ubuntu compatibility risks").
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
| Feedback loop | CI: typecheck, unit + architecture + integration tests, Playwright on Electron under xvfb (16 specs), 3-OS packaging + smoke launch, CRAP and duplication reports (report-only), the `Version:` gate, `ci-ok` | Responsive checks on only 2 screens (Cobrar, Informes). No visual regression. No Playwright retries, traces or failure artifacts. No real-data guard. No smoke launch on the shop's old Ubuntu release. `publish` re-uploads (`--clobber`) to the current release on every master push |
| Domain-event tech debt | Works | #58–#62 (not blocking go-live) |

## 3. Milestones

Agent-sized means one PR that can be verified on its own. ✅ = `agent-ready` issue exists. ☐ = to be written when the milestone before it is nearly done.

### M1: Feedback loop hardening (openMarket)
1. ✅ #189 Guard against real shop data (`.gitignore` + CI check)
2. ✅ #74 E2E reliability: retries, traces, failure artifacts, flaky budget
3. ✅ #174 Layout assertions on every main screen at 1024×700, 1366×768 and 1920×1080
4. ✅ #190 Visual regression baselines for key screens
5. ✅ #191 Publish a release only when the version changes
- Checklist item (not an issue): ☐ CI smoke-launch job that runs the Linux x64 `.deb` and `.AppImage` inside a container of the shop's old Ubuntu release, under xvfb. It is a go-live release gate. If it fails, the options are upgrading the shop OS (the maintainer's decision, `needs-human-review`) or pinning an older Electron line.

### M2: Persistence and backups (openMarket)
Approach: keep embedded SQLite (one file, no server for the shop to look after) and make it durable. WAL with `synchronous=FULL` and an integrity check on start. One ordered migration runner. Online `backup()` copies plus images, verified with `integrity_check`, with retention. Backups on startup, daily and before migrations, before external data loads and before restores. Restore swaps files on the next start, after a safety copy. Optional copy to a USB folder.
Paths on the shop machine: user data and backups live under `~/.config/OpenMarket/`, for example `~/.config/OpenMarket/openmarket.sqlite` plus the `backups/` folder beside it. Backups use the app's own SQLite online `backup()`, not a system `sqlite3` or other system tools. An optional USB copy goes to a mounted path such as `/media/<user>/<label>/`.
6. ✅ #192 SQLite durability settings and startup integrity check
7. ✅ #193 Ordered migration runner
8. ✅ #194 Backup capability (use case, store, retention, `npm run backup`)
9. ✅ #195 Automatic backups (startup, daily, before migrations)
10. ✅ #196 Restore (use case + CLI, safety copy first)
11. ✅ #197 Ajustes → Copias de seguridad

### M3: Go-live import (private companion repository)
The go-live import is handled in a private companion repository in the UnexpectedSoftware org, outside this plan's scope. This public repository is greenfield-only.

Public requirement that still applies here: OpenMarket's public write path (application use cases and aggregates) is the only way any external tool may write data, and backup/restore (M2) is used around any external data load.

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
1. ☐ Release PR (`Version: minor`, the only one), with notes and the Linux x64 installers (`.deb` primary, `.AppImage` fallback). The Linux package passing the old-Ubuntu smoke launch is the release gate for go-live. Windows and macOS builds stay in CI but aren't go-live targets.
2. ☐ Once M4 (VeriFactu local-only) is done, rehearse go-live on the shop's old Ubuntu machine (or a machine or VM with the same release, not only CI's ubuntu-latest), with the Linux build: install the release, configure the shop profile, issuer and printer, make a first sale, print the ticket, check the invoice number, check that the VeriFactu chain starts (first registration with no previous hash, stored locally), and take a manual backup copied to USB. Then the maintainer runs go-live at the production shop.
- Checklist item (not an issue): ☐ Command-line tools on the shop machine (for example `npm run backup` or the restore CLI) run through the packaged app, for example with `ELECTRON_RUN_AS_NODE=1` and the bundled runtime, or as an in-app action, so they don't depend on a system Node.

External tools, such as the private import, run on the same Linux machine and write only through the public use cases.

### Old Ubuntu compatibility risks

The shop machine runs **old Ubuntu (exact release to confirm with `lsb_release -a`)**, x64, installed by the maintainer.

- **Electron:** the app uses Electron 44, whose Chromium needs a recent glibc and system libraries (GTK 3, NSS, libgbm). The `.deb` and `.AppImage` may not start on an old Ubuntu release. Covered by the M1 checklist item: a CI smoke-launch job in a container of the matching old Ubuntu release, as a go-live release gate. If it fails, the options are upgrading the shop OS (the maintainer's decision, `needs-human-review`) or pinning an older Electron line.
- **Node runtime:** the official Node 22 and 24 binaries need glibc 2.28 or newer, and `node:sqlite` needs Node 22.5 or newer. Command-line tools on the shop machine therefore shouldn't depend on a system Node; they run through the packaged app (M6 checklist item).
- **Backups:** use the app's own SQLite online backup, not system `sqlite3` or tools. On old Ubuntu, a USB drive mounts at `/media/<user>/<label>`.
- **Rehearsal:** the go-live rehearsal must run on the same old Ubuntu release, not only on CI's ubuntu-latest (M6 step 2).

## 4. Rules for agents

- **Architecture:** DDD + hexagonal + CQRS as in `AGENTS.md` and the `openmarket-architecture` skill. Every write goes through aggregates and use cases (tests, fixtures, seeds and external tools too). No raw SQL inserts, no nulls to make data fit, time from the injected `Clock`. Never add to `KNOWN_VIOLATIONS`.
- **Design:** `openmarket-design` and `pos-layout`, plus `ui-review` before UI PRs. Spanish copy.
- **Ask before deviating:** a change that breaks the architecture or design rules, adds a new UI pattern without a mockup, or adds a runtime dependency gets a question on its issue and the `needs-human-review` label, and no PR. Agents skip `needs-human-review` issues.
- **Debatable but within the rules:** merge when green, label the PR `arch-review` and add an `## Architecture notes` section (decision, alternatives, why). The maintainer reviews these in pairing sessions.
- **Feedback loop:** every PR is verified automatically. Unit and architecture tests, integration tests for persistence, Playwright for behaviour, `expectSaneLayout` at 1024×700, 1366×768 and 1920×1080 for any screen it touches, and visual baselines updated on purpose and listed in the PR. Never weaken, skip or delete a test.
- **PR shape:** one issue is one PR, with `Closes #N` and the `om-finish` checklist. The body has **exactly one** `Version:` line: `Version: none` for everything except the final release PR (`Version: minor`). This overrides the "Version: minor" notes in older plans.
- **Real data:** no real shop data in the repo, its issues, PRs, CI or cloud agents. Never commit, paste or ask for it. #189 enforces this in CI.
- **Merging:** auto-merge when `ci-ok` is green. Docs-only PRs that change this plan wait for the maintainer.

## 5. Open questions for the maintainer (recommended default in bold)

1. **Local-only legality.** Storing registrations without sending is fine for development. In production, the law's "NO VERI*FACTU" mode also needs an electronic signature on each record and an event log. **Default: build local-only now, and switch on AEAT sending (VERI*FACTU mode, which has lighter obligations) before go-live. Decide at the end of M4.**
2. **Off-machine backups.** **A local copy in `~/.config/OpenMarket/backups/` plus an optional USB copy at `/media/<user>/<label>/`; no cloud for now.**
3. **Plugins screen scope.** **Only P2, P5 and P6 before go-live.**

### Resolved

- **VeriFactu deadline (company or autónoma).** Resolved: the deadline no longer depends on the shop's legal form. It is a single date, before 6 Oct 2028, under Real Decreto-ley 43/2026 (BOE 25 Nov 2026).
- **Branch protection.** Done: `ci-ok` is required in the `protected` ruleset and auto-merge is enabled.
- **Go-live target.** Resolved, with no target month: do a rehearsal on the shop's old Ubuntu machine once M4 (VeriFactu local-only) is done. Go-live follows whenever the maintainer is ready, well before 6 Oct 2028 (the VeriFactu deadline above).
- **Shop machine OS.** Resolved: the shop machine runs old Ubuntu (exact release to confirm with `lsb_release -a`), x64, installed by the maintainer. Go-live installer: the Linux x64 `.deb` (primary) or `.AppImage` (fallback, needs no FUSE 2). Windows and macOS builds stay in CI but aren't go-live targets.

### Moved

The import-specific questions (old system, database access, historical sales, VAT mapping) moved to the private companion repository.
