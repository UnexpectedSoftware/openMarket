# Property-based testing

Approved design for property-based testing in OpenMarket. The maintainer approved the recommended defaults. Negative-VAT rounding is implemented as half away from zero (decision 4). The maintainer still needs to confirm that choice against the tax rules. The sign-symmetry property asserts it.

## Recommendation

Adopt property-based testing in two layers.

1. **fast-check, in the existing mocha runner.** Domain invariants, report and date logic, and model-based sequences of use-case calls. Pull requests gate on this layer through the normal test run.
2. **Bombadil, report-only, nightly, outside `ci-ok`.** A time-boxed experiment against the built Electron app. It is not a required check until it has run clean and reproducibly for a few weeks, and only after an explicit decision to promote it.

fast-check fits the architecture as it is. It is pure JavaScript, MIT-licensed, and runs in mocha. Generators are built from the aggregates and value objects, so the rules against raw SQL and invalid state still hold.

Bombadil explores the rendered UI and can attach to an Electron app through remote debugging (`test-external`). At the time of this review it was version 0.8.1, pre-1.0, with shrinking and fuzzing marked experimental. Treat it as a bug finder. Putting it on a required check waits for the review in rollout PR 10.

Running a handful of fast-check properties against the revision this review was written from, offline, found three issues: the date-dependent end-to-end failure (root cause confirmed), a host-timezone dependency in `previousRange`, and a rounding asymmetry for negative VAT bases. The first is the reports fixture fix (rollout PR 0). The second is a separate fix in rollout PR 4. The third is fixed by rounding half away from zero (decision 4). The maintainer still confirms that rounding against the tax rules.

A property is an executable specification. The failure message is a small shrunk counterexample. That is a sharper signal than an example test that can be satisfied by special-casing the one input in the issue.

Every rollout pull request that is tests, docs, or CI only carries `Version: none` and the `arch-review` label. A fix that a property uncovers goes in its own pull request, with its own version decision.

### What the review checked

The Bombadil manual and CLI reference (v0.8.1) and this repository were read, and fast-check properties were run against a bundled copy of the revision under review, offline, in a scratch folder. Bombadil was not run, and it was not tried against Electron. The Electron claim comes from the CLI reference, not from a run.

## Why

The quality harness is strong on examples: typecheck, unit, architecture and integration tests, 16 Playwright specs under xvfb, CRAP and duplication reports, mutation testing run locally, and the required `ci-ok` check. It samples a few hand-picked cases. Money, VAT, dates and sequences are where the cases nobody wrote down hide.

The motivating case is `e2e/reports.spec.js`. Master run 44407993632 (18 Nov 2026, 22:04 UTC, which is 23:04 in the shop timezone) failed with Expected 30, Received 29 on `.report-column`. Later master runs on 8 Dec 2026 were docs-only, so the end-to-end job was skipped and the check passed without exercising that spec. A fixed example suite finds this only by the luck of when CI runs. A property that quantifies over the instant finds it in milliseconds and prints the instant.

| | |
| --- | --- |
| Cause | The fixture builds orders as now minus N times 24 hours (`secondsAgo` in `e2e/seed.js`, `madridDay` in the spec). The report window uses N calendar days (`rangeFor` in `user_interface/report/ranges.js`). |
| Trigger | A daylight-saving change inside the 29-day span, while the local time is within an hour of midnight. On 18 Nov the sale at 29 times 24 hours landed on 21 Oct, one calendar day late, so the first bucket had no sale and was dropped: 29 columns. |
| Reproduced | A property over arbitrary instants finds it in about 200 runs and shrinks to a single instant. About 0.7% of 15-minute slots in a year disagree, all in the hour around midnight in the shop timezone after a clock change. |
| Next exposure | The spring clock change on 28 Mar 2027 through about 26 Apr 2027, between 00:00 and 01:00 in the shop timezone. |

The fixture fix subtracts calendar days in the shop timezone. That work is rollout PR 0 and may already be open as pull request #203. This document does not change those files. The property that locks the rule lands with the report properties (PR 4), which depends on PR 0.

Properties run against that same revision:

| Property | Code under test | Result | What it means |
| --- | --- | --- | --- |
| A sale N times 24 hours ago falls on the first day of an N-day window, for any instant | `ranges.js` `rangeFor`, fixture arithmetic | Counterexample | Confirms the end-to-end root cause. The fixture is wrong. The application window is correct. |
| `previousRange` has the same number of days as the range, for any instant and span | `reportPeriod.js` `previousRange` | Counterexample under `TZ=Europe/Madrid` and `America/New_York`. Passes under UTC. | The prior window is computed with host-local moment arithmetic. A range that crosses a clock change gains an extra day in the comparison figures on a machine set to a daylight-saving timezone. Not yet triaged for production impact. The fix is decided: calendar-day arithmetic (decision 5), in its own pull request. |
| `VatBreakdown` base for gross −g equals minus the base for +g | `VatBreakdown.js` `baseOf` | Holds, after rounding half away from zero | Previously, 24409132 cents at 21% gave base 20172836 and the negated gross gave −20172837. The mirror now holds: both bases are 20172836 apart only by the sign. An F2 still rejects a negative line. Confirmation against the tax rules is still open (decision 4). |
| `eachDay` of the 7-day and 30-day presets has exactly 7 and 30 days, for any instant | `ranges.js` and `reportPeriod.js` `eachDay` | Holds | The app logic is right. The test fixture was the problem. |
| `bucketSales` conserves total cents, with ordered disjoint buckets | `reportPeriod.js` `bucketSales` | Holds | Keep as a permanent property. |
| Base plus quota equals gross. A line amount is within half a cent. Euros round-trip. `VatRate` codes round-trip. | `Money`, `VatBreakdown`, `VatRate` | Holds | Cheap, stable properties. Eight properties at 20,000 runs finished in well under a second. |

## The two layers

### fast-check

Domain properties and model-based use-case properties. Both run in mocha. Pull requests gate through the existing test run, so through `ci-ok`, at 100 runs per property, with the seed printed. The nightly deep run (`.github/workflows/property-nightly.yml`) uses 10,000 runs and does not gate. Property specs run at `retries: 0`.

### Bombadil

Property-based testing for user interfaces. A Rust command-line tool explores a page: it captures state, checks properties, picks the next action, and repeats. It is a nightly, report-only experiment against the built Electron app. It is not part of `ci-ok`.

| Question | Answer from the manual | Confidence |
| --- | --- | --- |
| What is it? | A Rust CLI that autonomously explores a web page, captures state, checks properties, picks the next action, and repeats. | High: manual introduction and "How it works". |
| How are properties written? | In TypeScript or JavaScript. Extractors read state from the DOM (`extract`). Formulas use a form of linear temporal logic: `always`, `next`, `eventually`, `now`, `and`, `or`, `implies`, `not`. The manual's examples include invariants, a notification-count sliding window, and a counter state machine. | High: manual sections 3.4 and 3.7. |
| How are actions chosen? | Default generators for clicks, typing, navigation and similar actions, plus `actions(...)` with weights and `registerCustomAction` for multi-step flows. The default properties catch uncaught exceptions, unhandled rejections, error logs, and HTTP 4xx and 5xx. | High. |
| How does it drive the browser? | Over the Chrome DevTools Protocol. `browser test` launches a browser it manages. `browser test-external` attaches to a browser or Electron app started with a remote debugging port, using `--remote-debugger` and `--create-target`. | High for the CLI. Not run for this review. |
| Electron or `file://` pages? | The reference describes `test-external` for an Electron app and says a `file://` origin keeps exploration on that exact file. OpenMarket's renderer loads `dist/app.html` as a `file://` URL with `nodeIntegration` on. JavaScript instrumentation for coverage may or may not work there. | Medium: the spike has to answer this. |
| Reproduction | Every run writes a trace file. `--reproduce` replays it and fails on divergence, described as best-effort. The CLI reference has no seed option. Reproducibility is by trace replay. | High. |
| Shrinking and inspection | `browser shrink` searches for a shorter violating trace. It is documented as experimental. `browser inspect` shows a timeline with screenshots. `trace` prints states, with `--json` for `jq`. | High. |
| CI | The official GitHub Action (`bombadil-action`) installs Chrome for Testing. Its README says v3 defaults to 0.7.x, while the manual is 0.8.1. For Electron, the workflow runs the CLI itself. Electron brings its own Chromium. Flags: `--time-limit`, `--exit-on-violation`, `--output-path`, `--headless`. | Medium. |
| Maturity and license | MIT (npm metadata). At the time of this review: first published 10 Feb 2026, 29 versions, latest 0.8.1 on 4 Dec 2026. Version 0.8.0 broke the trace format. Fuzz, shrink, and chrome-headless-shell are labelled experimental. Built by Antithesis, and also runs inside their platform. | High. |

Pin the spike to 0.8.1. Do not depend on the trace format.

## Options compared

| Option | Catches | Cost and risk | Fit | Verdict |
| --- | --- | --- | --- | --- |
| A. Bombadil only | Crashes, console errors, odd UI sequences, layout and state glitches in the renderer. | Young tool. Electron and `file://` unproven. Experimental shrinking. Slow. Hard to assert money rules through the DOM. | A black box. It never sees domain boundaries, so it cannot check VAT or stock rules directly. | Not enough alone. |
| B. fast-check properties | Domain invariants, parsing and rounding, date edges, serialization round trips. | One MIT devDependency. Runs in mocha in milliseconds. Seeds and shrinking are built in. Needs generators and discipline about oracles. | Tests the aggregates and value objects through their public API. | Do now. |
| C. fast-check model-based commands | Bad sequences of use-case calls: stock, orders, invoice numbering, event delivery. | Needs a simple model, a fresh temporary SQLite database per run, and fewer runs (tens, not thousands). Slower than pure properties. | Drives use cases through `application/index.js` against the real container, so writes still go through the domain. | Do second. |
| D. Both layers (B, C, and Bombadil) | Everything above, plus UI-level behaviour. | The most to maintain. Bombadil stays non-gating until it is proven. | Sound when each layer keeps its own job. | Recommended. Staged. |

Playwright keeps the 16 scripted end-to-end specs. Properties cover the space between them.

## Where the code lives

| Concern | Layer | Tool | Where |
| --- | --- | --- | --- |
| Money, quantity, rounding, VAT breakdown, `VatRate` codes | Domain | fast-check properties | `src/test/openMarket/domain/**/*.property.spec.js` |
| Order totals, payment change, mixed payments, invoice number format | Domain | fast-check properties | Same tree, next to the unit spec |
| Report windows, bucketing, comparison ranges, any clock-dependent code | Application and UI helpers | fast-check, with generated instants and a fake `Clock` | `src/test/openMarket/application/service/report/` |
| Stock, orders, sale statistics, invoice sequence across many calls | Use cases and persistence | fast-check commands against the real container and a temporary SQLite database | `src/itest/*PropertySpec.js` |
| VeriFactu record hash and chain (canonical string, 64 uppercase hex, chain links) | Plugin repository | fast-check under `node:test` | `openmarket-plugin-verifactu/test/*.property.test.js` |
| No crashes, no blank screen, till totals never negative or non-finite | Rendered UI | Bombadil spec | `e2e/bombadil/spec.js`, from `.github/workflows/bombadil-nightly.yml` |

Report windows are split across two modules today: `user_interface/report/ranges.js` (`rangeFor`) and `application/service/report/reportPeriod.js` (`previousRange`, `eachDay`, `bucketSales`). The properties that cover both live under `src/test/openMarket/application/service/report/`.

Arbitraries live in `src/test/openMarket/support/arbitraries` and feed the domain properties and the use-case command sequences. Both of those run in CI: 100 runs per property on a pull request, 10,000 on the nightly job. The Bombadil spec runs only in `.github/workflows/bombadil-nightly.yml`, against the built Electron app, and does not gate.

fast-check is a devDependency used only under `src/test`, `src/itest`, and `e2e`. An architecture test, next to the existing check that keeps the domain free of I/O and framework packages, fails if any file under `src/openMarket` imports it.

## Generator rules

These keep properties consistent with the architecture tests and `AGENTS.md`.

1. Generators build values only through factories and constructors: `Money.ofCents`, `Quantity.ofMilli`, `VatRate.of`, `Order.draft` with `addLine` and `place`, `Product.create`. A generator must be unable to produce an invalid aggregate. That is the existing rule for test helpers. Reuse `support/catalog.js` and `support/placedOrder.js`.
2. Invalid-input properties assert the opposite: any garbage input either yields a valid value or throws a typed `AppError` subclass. Never a bare `Error`, and never silent coercion to null.
3. Time is a fake `Clock` built from a generated instant. Generators must not call `Date.now`. The existing architecture test already forbids that in `domain/` and `application/`.
4. Use-case sequences write through the application facade (`OpenMarket.get(...)`) and the repositories, never through SQL.
5. `.mocharc.cjs` sets `retries: 2`. A retry of a random property runs with a new seed and can hide a real counterexample. Property specs call `this.retries(0)`. The runner also logs the seed on every attempt (`fc.configureGlobal` in the rollout).
6. Property files use the `*.property.spec.js` suffix so the current `npm test` glob picks them up. An `npm run test:property` script reads `FC_NUM_RUNS` for the deep nightly run.

### Property tags

Every property test is tagged by what it actually exercises: domain (domain behaviour, aggregates and use cases), storage (persistence and round trips), or pure-utility (date arithmetic, formatting, other pure helpers). A pure-utility property must have a one-line justification in the PR body explaining why randomized testing beats fixed boundary cases, or the PR is not merged.

**Tagging mechanism.** Each property carries a comment on the line above its `it(`, with exactly one of three values:

```js
// property: domain
it('keeps the order total equal to the sum of its lines', () => { /* … */ });

// property: storage
it('round-trips a saved aggregate through the repository', () => { /* … */ });

// property: pure-utility
it('keeps a custom window the same length and contiguous', () => { /* … */ });
```

| Tag | Use it when the property mainly exercises |
| --- | --- |
| `domain` | Domain behaviour, aggregates, value objects, and use cases, including model-based use-case sequences. |
| `storage` | Persistence and round trips: a repository saves and loads an aggregate unchanged, migrations keep stored data valid. |
| `pure-utility` | Pure helpers with no domain state: date arithmetic, report windows, formatting, parsing, other pure functions. |

The tag goes on each `it(`, not on the `describeProperty` title, because one suite can mix kinds, and a title tag would change the test name that mocha prints and `--grep` matches. A comment needs no test-code change and is easy to find with `grep -n '// property:'`. Tag by what the property actually exercises, not by the folder it lives in. A model-based sequence that also writes to SQLite is `domain` when its claim is about use-case behaviour, and `storage` when its claim is about what was persisted.

For a `pure-utility` property, the one-line justification goes in the pull request body, for example under "Architecture notes". Fixed boundary cases (clock changes, month and year ends, a leap day, the minimum and maximum span) are usually the better fit for pure date and formatting helpers, because those failures sit at known edges and the inputs are a small, enumerable space. A pure-utility property without that justification is not merged.

Existing properties are not tagged yet. Tagging them is separate work.

## Example properties

Status is what was actually run against the revision under review. Sketches use fast-check as `arb` and `fc`. They illustrate the oracle. The pull request that adds a property chooses the final test API. Each adopted property cites the rule it encodes.

### 1. Line amount is correct to within half a cent (ran, holds)

```js
it('prices a line within half a cent of the exact product', () => {
  fc.assert(fc.property(arb.cents(), arb.milli(), (cents, milli) => {
    const line = Money.ofCents(cents).times(Quantity.ofMilli(milli)).cents;
    return Math.abs(line * 1000 - cents * milli) <= 500;
  }));
});
```

`times()` is not additive over split quantities. Rounding is per line, which the unit spec already documents. A property run is what shows which laws hold.

### 2. VAT breakdown conserves money (ran, holds)

```js
const lines = fc.array(
  fc.record({amount: arb.money(), rate: arb.vatRate()}),
  {maxLength: 30}
);

it('splits every group into base plus quota equal to gross, and loses no cents', () => {
  fc.assert(fc.property(lines, ls => {
    const rows = VatBreakdown.fromLines(ls);
    return rows.every(r => r.base.cents + r.quota.cents === r.gross.cents)
      && sum(rows.map(r => r.gross.cents)) === sum(ls.map(l => l.amount.cents));
  }));
});
```

The sign-symmetry check holds under half away from zero and is adopted. The old counterexample is now a permanent example: gross 24409132 cents at 21% has base 20172836, and the negated gross has base −20172836. `VatBreakdown` rounds the base once per rate, half away from zero. An F2 still rejects a negative line or total.

### 3. VatRate round trip and typed rejection (round trip ran, holds)

```js
it('parses back every code it prints', () => {
  fc.assert(fc.property(
    fc.constantFrom(...VatRate.options().map(o => o.code)),
    code => VatRate.fromCode(code).code() === code
  ));
});

it('accepts or rejects any input with a typed error, never coerces', () => {
  fc.assert(fc.property(fc.anything(), input => {
    try {
      return VatRate.from(input) instanceof VatRate;
    } catch (e) {
      return e instanceof InvalidVatRateError;
    }
  }));
});
```

### 4. Payment: change and mixed parts (sketch)

Cash gives exact change, and an under-tender throws `InvalidPaymentError`. For any split of the total into parts, `Payment.mixed` keeps the sum of the parts equal to the total, and parts that do not add up are rejected.

### 5. Report windows and bucketing (ran: holds, and one counterexample)

A 30-day preset spans 30 calendar days at any instant. That holds. `bucketSales` keeps every cent and returns ordered, disjoint buckets. That holds.

The comparison window having the same length as the range fails when the host zone observes daylight saving (`Europe/Madrid`, `America/New_York`) and passes under UTC. Decision 5 adopts calendar-day arithmetic. The property becomes an assertion only with that fix.

### 6. Fixtures in calendar days, not hours (ran, fails on the old fixture)

An order seeded N days ago lands on the first day of an N+1 day window, for any instant. The old helper subtracted `N * 24` hours. The fix, in rollout PR 0, subtracts calendar days in the shop timezone and is used by `e2e/seed.js` and the specs. Curated edge instants stay as examples: clock changes, 23:59, 00:00, month ends, 29 February.

### 7. Use-case model: stock, orders and sale statistics (sketch)

Commands such as add stock, create order, and disable product, up to about 25 commands and about 50 runs. Each run builds a fresh container with a temporary SQLite database through the DI container. After each command the real shop matches a simple model:

- stock equals the model stock
- a low-stock event is recorded if and only if stock is at or below the minimum
- the order total equals the sum of the line amounts
- incremental `product_sale_day` equals `rebuildFromOrders()`
- delivering the same `OrderCreated` event twice does not double-count

### 8. Invoice numbering (sketch)

The model is a map from series to the last number. For any interleaving of issue and cancel across series:

- numbers per series are 1, 2, 3, … with no gap and no reuse after a cancel
- `InvoiceNumber` formatting pads to 6 digits and parses back to the same series and number
- a series that fails `InvoiceNumber.isSeries` is rejected with `InvalidInvoiceNumberError`

Confirm the cancellation rule against `Invoice.js` before writing the oracle.

### 9. VeriFactu hash and chain, in the plugin repository (sketch)

The hash is 64 uppercase hex characters, deterministic, and changes when any field changes. A record embeds the previous `huella` verbatim. The AEAT vectors in `test/vectors` stay as examples. The properties sit beside them. When the chain check planned in M4 exists, add: tampering with record k changes k and breaks every later link.

### 10. Bombadil spec for the renderer

`e2e/bombadil/spec.js` re-exports the Bombadil browser defaults: no uncaught exceptions, no unhandled rejections, no `console.error`, and no document navigation status of 400 or higher. Three shop properties sit beside them. They are checked on a settled page, so a reload in progress is not a blank screen.

| Property | Rule |
| --- | --- |
| `shellStaysUsable` | After every action, including rail navigation, back, and reload, a settled page still shows the nav rail, `#main`, a heading, and some text. |
| `renderedMoneyIsFinite` | A visible line that contains `€` or `EUR` never contains `NaN`, `Infinity`, `undefined`, or `[object`. |
| `tillTotalsStayNonNegative` | Every `.sell-total` is finite and has no minus sign. Zero holds. Other screens are not checked for a minus. |

The body-wide text check from the original sketch is not used. A random string typed into a field would fail it. Money lines and the till total are the checks that stay quiet unless the screen draws a bad amount.

The run uses a temporary user-data directory, never a real one.

## Running the Bombadil spike

The spike is report-only. PR 10 decides whether to keep it, expand it, or drop it, after about two weeks of nightly runs. Until that decision it stays outside `ci-ok`.

The workflow launches the production bundle (`dist/main.js`) with the Electron binary the end-to-end tests use. It does not install a packaged build. The process gets a new temporary directory, `--user-data-dir`, `--remote-debugging-port`, and `OPENMARKET_USER_DATA` pointed at that same directory. Those are existing Electron and application switches. The directory is deleted when the run ends. The database starts empty; the app creates it. Exploration may write through the screens. The launcher refuses to start if that directory is the production shop profile, and it checks afterwards that `~/.config/OpenMarket` was not modified. `OPENMARKET_FAKE_PRINTER=1` keeps a print action off a real device.

Bombadil stays pinned at 0.8.1. `e2e/bombadil/install.sh` downloads the release binary for this machine and checks its SHA-256 before installing it under `e2e/bombadil/bin/` (gitignored). The specification imports resolve inside that binary, so the npm package is not a dependency. The pinned Linux x86_64 checksum is `5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f`.

### Local run

From a checkout, on Linux. Use xvfb when there is no display. macOS arm64 uses the same installer script and a different pinned binary.

```text
./e2e/bombadil/install.sh
npm ci
npm run build
xvfb-run -a npm run test:bombadil
```

`BOMBADIL_TIME_LIMIT` defaults to `3m`, the same limit as the nightly job. A shorter run is `BOMBADIL_TIME_LIMIT=45s xvfb-run -a npm run test:bombadil`. The command exits non-zero when a property fails or the debugger does not attach. That exit is for the person at the terminal. The nightly job records it and continues.

Bombadil attaches with `browser test-external --remote-debugger` and does not open a second window (`--create-target` stays off). The origin is the `file://` URL of `dist/app.html`, without the hash, so hash routes stay inside the same file. The time box is `--time-limit`. `--exit-on-violation` stops at the first failed property so the trace is the path that reached it. If exploration stalls, for example on a native file dialog, the launcher stops the processes 90 seconds after the time limit.

The spec imports `always` and `extract` from `@antithesishq/bombadil`. Importing them from `@antithesishq/bombadil/browser` makes 0.8.1 throw `TypeError: not a callable function` while loading the spec. The defaults still come from `@antithesishq/bombadil/browser/defaults`.

A local Linux run under xvfb attached to the open window, walked the rail (including reload and back), and finished 30 seconds with `violations: 0`. That is one short sample. The nightly 3-minute runs are what PR 10 reads. JavaScript instrumentation did not stop the app. The trace's `branches` list was empty, so coverage of the `file://` bundle is not something to rely on. Chromium may log a failure to reach D-Bus in `electron.log`. That is the main process, not a renderer `console.error`, and `noConsoleErrors` does not treat it as a violation.

Outputs, all under `test-results/bombadil/`:

| File | What it is |
| --- | --- |
| `trace.bin` | The trace, including screenshots. The format changed in 0.8.0. Do not parse the binary from another tool. |
| `trace.jsonl` | `bombadil trace --json` for this trace. One JSON object per state. |
| `report.txt` | Version, exit code, state count, page URL, origin, and one line per violation. |
| `electron.log` | The Electron process log for this run. |

### Reading a report

`report.txt` is the short version. A clean run says `violations: 0`, `exit: 0`, and a `states` count. A finding names the property, the state index, and the page URL.

`trace.jsonl` is one JSON object per state. The fields that matter are `index`, `metadata.state.url`, `metadata.action`, `metadata.violations`, and `metadata.snapshots`. A holding state has `"violations": []`. A violation object has a `name`, which is the exported property (`shellStaysUsable`, `renderedMoneyIsFinite`, `tillTotalsStayNonNegative`, `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors`, `noHttpErrorCodes`). The shop snapshot is named `screen` and holds `settled`, `usable`, `moneyProblem`, and `tillProblem`. Do not depend on the other fields. The trace format changed in 0.8.0.

```text
./e2e/bombadil/bin/bombadil trace test-results/bombadil/trace.bin
./e2e/bombadil/bin/bombadil trace --json test-results/bombadil/trace.bin
./e2e/bombadil/bin/bombadil trace test-results/bombadil/trace.bin --screenshots test-results/bombadil/screenshots
```

`bombadil browser inspect test-results/bombadil/trace.bin` opens the timeline. It needs a display.

Replay is best-effort and needs the same options. A fresh empty database will not match a trace that created rows, so a replay can diverge:

```text
bombadil browser test-external --remote-debugger http://127.0.0.1:PORT \
  --reproduce test-results/bombadil/trace.bin \
  FILE_URL e2e/bombadil/spec.js
```

`FILE_URL` is the origin line in `report.txt`. Shrinking (`bombadil browser shrink`) is experimental and is not part of the nightly job.

The nightly artifact `bombadil-trace` holds the same files for 30 days. Download it from the workflow run. The job summary prints `report.txt`. A violation is a finding to triage. It does not fail the job and it does not fail `ci-ok`.

## CI policy

Pull requests gate through the normal test run (`npm test` / `test-all`, and therefore `ci-ok`) at **100 runs per property**, with the seed printed. The nightly deep run is `.github/workflows/property-nightly.yml` (also `workflow_dispatch`). It runs `npm run test:property` with **10,000 runs** (`FC_NUM_RUNS=10000`), prints the seed, and on failure uploads that log and fails the job. It does not gate and is not part of `ci-ok`. Property specs run at **`retries: 0`**. Other specs keep `retries: 2`.

Bombadil is report-only. `.github/workflows/bombadil-nightly.yml` runs on the nightly schedule and on `workflow_dispatch`. It does not run on `pull_request`. The explore step is `continue-on-error`, and the trace is uploaded as an artifact. The workflow is not part of `ci-ok` until an explicit decision promotes it. That decision is rollout PR 10, after about two weeks of nightly runs.

| | fast-check | Bombadil |
| --- | --- | --- |
| Runtime | Pure properties take milliseconds each. Eight properties at 20,000 runs took well under a second in the review. Date properties that use moment take a few seconds per 5,000 runs. The pull-request default is 100 runs per property. Model-based runs are about 50, and take seconds each. | Time-boxed by `--time-limit`, for example 3 minutes in a nightly job after the build. Needs xvfb, which the end-to-end job already has. |
| Gating | Pull-request runs gate through the existing `test-all`, so through `ci-ok`. The deep run is `.github/workflows/property-nightly.yml`: scheduled, and not required. | Report-only. Not part of `ci-ok` until promoted by an explicit decision. |
| Seeds and reproducibility | The seed and the shrink path are printed on failure. Pin the seed per run and log it. Rerun with the seed and the path, then add the shrunk counterexample as a permanent example. | One trace file per run. `--reproduce` is best-effort and fails on divergence. No seed flag was found. Upload the trace as an artifact. |
| Shrinking | Built in and reliable. It produces a minimal input. | Experimental. Expect long traces in bug reports. |
| Flakiness | A property that fails is a real counterexample unless the oracle is wrong. The danger is `retries: 2` re-running with a new seed. Property specs use `retries: 0`, and the seed is logged on each attempt. | Real timers and an async renderer make runs non-deterministic. Treat each violation as a finding to triage, not a gate. |
| Data | Synthetic generators only. | Always a temporary user-data directory. The spike starts from the empty database the app creates. Never a real shop database, in line with the real-data guard (#189). |

### How agents use it

- A property is an executable specification. An agent cannot pass it by hard-coding the example from the issue. A shrunk counterexample, such as one instant or one amount, is a precise, small bug report.
- The loop is: write the property from the issue text, watch it fail with a seed, fix the code, and commit the shrunk counterexample as a regression example.
- Never weaken or delete a property to make a change pass. Changing a property's assertion requires a "Property change" section in the PR body and the `arch-review` label. Narrowing the generated inputs so a known counterexample disappears is weakening the property.
- Mutation testing and properties complement each other. One property tends to kill many arithmetic mutants in domain files, which is what the `om-finish` checklist asks for.
- For Bombadil, `bombadil trace --json` gives a machine-readable list of states, actions and violations.
- A date-sensitive failure that appears only at certain hours, as on 18 Nov 2026, is what a quantified property surfaces on the next run.

## Risks

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Wrong oracle: the property encodes a rule the shop does not follow, such as a rounding or tax rule | Medium | Each property cites the rule it encodes. Negative VAT rounding is half away from zero, and the property asserts the mirror. The maintainer still confirms that choice against the tax rules. |
| A random failure blocks unrelated pull requests through the required check | Low to medium | Small pull-request runs, seed printed, then fix or add the counterexample. Deep runs are not required. |
| Retries hide counterexamples | High if unaddressed | Zero retries for property specs, and the seed logged on each attempt. |
| Bombadil is young: 0.x, a trace-format break in 0.8.0, experimental shrink and fuzz | High | Spike only, report-only, version pinned, no hard dependency on its output format. |
| Electron specifics: `file://` origin, `nodeIntegration` in the renderer, native print or file dialogs, instrumentation | Observed on the first local run | `test-external` attaches. Hash routes stay on `dist/app.html`. Reload and the rail ran, and the properties held for that 30-second sample. Instrumentation did not stop the app. A native file dialog can still stall a run; the launcher's watchdog stops it. `OPENMARKET_FAKE_PRINTER=1` keeps printing off a real device. |
| UI exploration performs destructive actions | Certain, by design | A temporary user-data directory. The spike starts from the empty database the app creates. Never a real database. |
| Maintenance cost of generators and oracles | Medium | Few properties, each tied to a rule or a past bug. Reuse the existing catalog helpers. |
| Supply-chain surface of two more tools | Low | Both MIT. fast-check is a devDependency only, with an architecture test that keeps it out of the app. Bombadil runs only in a separate workflow. |

## Rollout

Small pull requests. Rows that are tests, docs, or CI only carry `Version: none` and the `arch-review` label. Where a property exposes a real defect, the fix is a separate pull request with its own version decision.

PR 0 is the reports end-to-end fixture fix. This document is PR 1. PRs 0–4 and 6–8 are merged. PR 5 implemented half away from zero and still asks the maintainer to confirm it against the tax rules. PR 9 is the Bombadil spike in this document. PR 10 records whether to keep that spike, expand it, or drop it, after about two weeks of nightly runs.

| PR | Content | Type | Depends on |
| --- | --- | --- | --- |
| 0 | Fix the end-to-end fixture to subtract calendar days in the shop timezone, in `e2e/seed.js` and `reports.spec.js`. Independent of this review. May already be open as #203. Later rollout pull requests leave those files to PR 0. | Test only | None |
| 1 | `docs/design/property-testing.md` (this document), plus the rule in `AGENTS.md` and `.cursor/rules/tests.mdc`: never weaken or delete a property to make a change pass. | Docs | Approval of the review |
| 2 | fast-check devDependency, `support/arbitraries`, seed logging via `fc.configureGlobal`, zero retries for property specs, the architecture test, and the first properties for `Money`, `Quantity`, `VatRate` and `VatBreakdown` (conservation only, not sign symmetry). | Test | 1 |
| 3 | `Payment`, order total, and `InvoiceNumber` properties. | Test | 2 |
| 4 | Report and date properties with fake `Clock` instants. The `previousRange` host-timezone finding is a separate fix pull request with `Version: patch` and its test. | Test, plus one fix PR | 2, 0 |
| 5 | Negative-amount VAT rounding, implemented as half away from zero, plus the mirror property and R5 corrective invoices that may carry signed amounts. An F2 still rejects negatives. The maintainer still confirms the rounding against the tax rules. | Domain | Decision 4 |
| 6 | Model-based use-case properties in `src/itest`: stock, orders, statistics rebuild, invoice sequence. | Test | 2, and a way to build a fresh container per run |
| 7 | Plugin repository: hash and chain properties beside the AEAT vectors. | Test (other repository) | None |
| 8 | Nightly workflow `.github/workflows/property-nightly.yml`: `npm run test:property` with `FC_NUM_RUNS=10000`. Prints the seed. On failure, uploads the seed and counterexample and fails the job. Not required, and not part of `ci-ok`. | CI | 2 |
| 9 | Bombadil spike: `e2e/bombadil/spec.js`, Electron on a temporary user-data directory with remote debugging, `.github/workflows/bombadil-nightly.yml` for 3 minutes, report-only, trace uploaded. Not on `pull_request` and not part of `ci-ok`. | CI and test | 8 |
| 10 | Review after about two weeks of nightly runs. Promote Bombadil, keep it report-only, or drop it. Record the decision in this document. | Docs | 9 |

## Decisions

The review listed these as open questions. The maintainer approved the recommended defaults. They are decided as follows.

| # | Question | Decision |
| --- | --- | --- |
| 1 | Add fast-check as a devDependency now? | Yes. MIT, tests only, with the architecture test that keeps it out of `src/openMarket`. |
| 2 | Should pull requests gate on properties, or only the nightly run? | Pull requests gate at 100 runs per property, through the normal test run, with the seed printed. The nightly deep run does not gate. |
| 3 | Bombadil: spike, adopt, or skip? | A time-boxed spike, report-only, pinned to 0.8.1, outside `ci-ok`. Decide after about two weeks of nightly runs (PR 10). |
| 4 | Negative amounts in VAT bases: round half toward plus infinity, or half away from zero? | Half away from zero, so a credit mirrors the sale. Implemented in `domain/money/roundHalfAway.js` and used by line amounts and VAT bases. An F2 still rejects a negative line or total. The maintainer still confirms this against the tax rules. |
| 5 | Should the Informes comparison window use calendar-day arithmetic instead of host-local milliseconds? | Yes. The figures do not depend on the machine timezone. The fix is its own pull request (`Version: patch`) alongside the report properties (PR 4). |
| 6 | How should end-to-end tests vary the time? | Playwright `page.clock` if it works in the Electron renderer, checked during the Bombadil spike. Otherwise a few curated edge instants. No time override in the production build. |
| 7 | Who may change a property's assertion? | Anyone, provided the pull request body has a "Property change" section and the `arch-review` label. |
| 8 | Use the same pattern in the VeriFactu plugin repository? | Yes, as a separate pull request there. Keep the AEAT vectors as examples. |
| 9 | Run property specs with `retries: 0` while other specs keep `retries: 2`? | Yes. |

### Still to confirm

**4. Negative amounts in VAT bases.** The working rule is half away from zero. Gross 24409132 cents at 21% has base 20172836, and the negated gross has base −20172836. The sign-symmetry property asserts that mirror. The maintainer still needs to confirm the rule against the tax rules. Until then it is the behaviour the domain uses, not a closed tax ruling.

## Sources

- [Bombadil manual: Introduction](https://antithesishq.github.io/bombadil/browser/1-introduction.html)
- [Bombadil: Why Bombadil](https://antithesishq.github.io/bombadil/browser/1.1-why-bombadil.html)
- [Bombadil: How it works](https://antithesishq.github.io/bombadil/browser/1.2-how-it-works.html)
- [Bombadil: Formulas and temporal operators](https://antithesishq.github.io/bombadil/browser/3.4.3-formulas.html)
- [Bombadil: test-external (Electron and remote debugging)](https://antithesishq.github.io/bombadil/browser/5.1.2-bombadil-browser-test-external.html)
- [Bombadil: Reproducing violations](https://antithesishq.github.io/bombadil/browser/4.1-reproducing-violations.html)
- [Bombadil: Shrinking violations (experimental)](https://antithesishq.github.io/bombadil/browser/4.2-shrinking-violations.html)
- [Bombadil repository and changelog (0.8.1)](https://github.com/antithesishq/bombadil/blob/main/CHANGELOG.md)
- [bombadil-action for GitHub Actions](https://github.com/antithesishq/bombadil-action)
- [Antithesis: property-based testing guide](https://antithesis.com/docs/resources/property_based_testing/)
- [fast-check: properties](https://fast-check.dev/docs/core-blocks/properties/)
- [fast-check: model-based testing](https://fast-check.dev/docs/advanced/model-based-testing/)
- [fast-check repository](https://github.com/dubzzz/fast-check)
- [Playwright: clock](https://playwright.dev/docs/clock)
- [Playwright: Electron](https://playwright.dev/docs/api/class-electron)
