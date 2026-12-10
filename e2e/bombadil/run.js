'use strict';

/**
 * Launch the built app on a throwaway user-data directory with remote
 * debugging, then run Bombadil against the open window.
 *
 * The shop database is the empty one the app creates in that directory.
 * The production profile under ~/.config/OpenMarket is not used. The
 * directory is removed when the process exits.
 */

const {spawn, spawnSync} = require('child_process');
const {createRequire} = require('module');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const electronPath = createRequire(__filename)('electron');
const root = path.join(__dirname, '..', '..');
const specPath = path.join(__dirname, 'spec.js');
const outputDir = path.join(root, 'test-results', 'bombadil');
const PROFILE = path.join(os.homedir(), '.config', 'OpenMarket');

let electronChild = null;
let explorerChild = null;
let userData = null;
let stopping = false;

function bombadilBinary() {
  if (process.env.BOMBADIL) {
    return process.env.BOMBADIL;
  }
  const local = path.join(__dirname, 'bin', 'bombadil');
  if (fs.existsSync(local)) {
    return local;
  }
  return 'bombadil';
}

function timeLimit() {
  return process.env.BOMBADIL_TIME_LIMIT || '3m';
}

function durationMs(text) {
  const match = /^(\d+)(ms|s|m|h)$/.exec(text);
  if (!match) {
    throw new Error('BOMBADIL_TIME_LIMIT must look like 45s or 3m');
  }
  const amount = Number(match[1]);
  const scale = {ms: 1, s: 1000, m: 60000, h: 3600000};
  return amount * scale[match[2]];
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`devtools HTTP ${response.statusCode}`));
          return;
        }
        resolve(body);
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error('devtools HTTP timed out')));
    request.on('error', reject);
  });
}

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('devtools evaluation timed out'));
    }, 2000);
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('devtools socket failed'));
    });
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {expression, returnByValue: true}
      }));
    });
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) {
        return;
      }
      clearTimeout(timer);
      socket.close();
      if (message.result && message.result.exceptionDetails) {
        reject(new Error('devtools evaluation failed'));
        return;
      }
      const remote = message.result && message.result.result;
      resolve(remote ? remote.value : undefined);
    });
  });
}

function fileOrigin(targetUrl) {
  const url = new URL(targetUrl);
  url.hash = '';
  url.search = '';
  return url.href;
}

function profileStamp() {
  if (!fs.existsSync(PROFILE)) {
    return null;
  }
  const stat = fs.statSync(PROFILE);
  return `${stat.mtimeMs}:${stat.size}`;
}

function assertProfileUntouched(before) {
  const after = profileStamp();
  if (before !== after) {
    throw new Error('The production shop profile changed during the run.');
  }
}

function assertThrowaway(directory) {
  const resolved = fs.realpathSync(directory);
  if (resolved === PROFILE || resolved.startsWith(PROFILE + path.sep)) {
    throw new Error('Refusing to launch against the production shop profile.');
  }
}

function assertDist() {
  const main = path.join(root, 'dist', 'main.js');
  const page = path.join(root, 'dist', 'app.html');
  if (!fs.existsSync(main) || !fs.existsSync(page)) {
    throw new Error('Run npm run build before npm run test:bombadil.');
  }
}

function stopChild(child) {
  if (!child || child.exitCode != null || child.signalCode) {
    return;
  }
  child.kill('SIGTERM');
}

function removeUserData() {
  if (!userData) {
    return;
  }
  fs.rmSync(userData, {recursive: true, force: true});
  userData = null;
}

function commandOutput(binary, args) {
  const result = spawnSync(binary, args, {encoding: 'utf8'});
  return `${result.stdout || ''}${result.stderr || ''}`.trim();
}

function writeReports(binary, details) {
  fs.mkdirSync(outputDir, {recursive: true});
  const tracePath = path.join(outputDir, 'trace.bin');
  const jsonPath = path.join(outputDir, 'trace.jsonl');
  let traceText = '';
  if (fs.existsSync(tracePath)) {
    const traced = spawnSync(binary, ['trace', '--json', tracePath], {encoding: 'utf8'});
    traceText = `${traced.stdout || ''}${traced.stderr || ''}`;
    fs.writeFileSync(jsonPath, traced.stdout || '');
    if (traced.status !== 0) {
      traceText += `\ntrace command exited ${traced.status}\n`;
    }
  } else {
    traceText = 'No trace file was written.\n';
  }
  const violations = unique(violationLines(traceText));
  const states = traceText.split('\n').filter(line => line.trim().charAt(0) === '{').length;
  const report = [
    `bombadil: ${details.version || 'unknown'}`,
    `exit: ${details.exitCode}`,
    `time limit: ${details.timeLimit}`,
    `states: ${states}`,
    `page: ${details.pageUrl || ''}`,
    `origin: ${details.origin || ''}`,
    `trace: ${fs.existsSync(tracePath) ? tracePath : 'missing'}`,
    `violations: ${violations.length}`,
    ...violations.map(line => `violation: ${line}`)
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(outputDir, 'report.txt'), report);
  return {violations, report};
}

function unique(lines) {
  const seen = new Set();
  return lines.filter(line => {
    if (seen.has(line)) {
      return false;
    }
    seen.add(line);
    return true;
  });
}

function violationLines(traceText) {
  const found = [];
  const lines = traceText.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.charAt(0) !== '{') {
      continue;
    }
    try {
      const state = JSON.parse(line);
      collectViolations(state, found);
    } catch (error) {
      // A non-JSON line from the trace command is not a state.
    }
  }
  return found;
}

function collectViolations(state, found) {
  const metadata = state.metadata || {};
  const list = metadata.violations;
  if (!Array.isArray(list)) {
    return;
  }
  const url = metadata.state && metadata.state.url ? metadata.state.url : '';
  list.forEach(item => {
    const name = item && item.name ? item.name : 'property';
    const index = state.index != null ? state.index : '?';
    found.push(`${name} at state ${index} ${url}`.trim());
  });
}

async function waitForTill(port) {
  const deadline = Date.now() + 30000;
  let last = 'debugger not open';
  while (Date.now() < deadline) {
    if (electronChild && electronChild.exitCode != null) {
      throw new Error(`Electron exited ${electronChild.exitCode} before the till was ready.`);
    }
    try {
      const body = await httpGet(`http://127.0.0.1:${port}/json/list`);
      const targets = JSON.parse(body);
      const page = targets.find(target => {
        return target.type === 'page' && String(target.url).indexOf('app.html') !== -1;
      });
      if (page && page.webSocketDebuggerUrl) {
        const ready = await evaluate(
          page.webSocketDebuggerUrl,
          "document.readyState === 'complete' && !!document.querySelector('#main h1, #main h2')"
        );
        if (ready === true) {
          return page;
        }
        last = 'till is still starting';
      } else {
        last = 'app.html is not in the debugger target list';
      }
    } catch (error) {
      last = error.message;
    }
    await delay(250);
  }
  throw new Error(`Could not attach to the till: ${last}`);
}

function launchElectron(port) {
  const log = fs.createWriteStream(path.join(outputDir, 'electron.log'));
  const child = spawn(electronPath, [
    '--no-sandbox',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${userData}`,
    path.join(root, 'dist', 'main.js')
  ], {
    env: Object.assign({}, process.env, {
      NODE_ENV: 'production',
      OPENMARKET_USER_DATA: userData,
      OPENMARKET_FAKE_PRINTER: '1'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on('error', error => {
    log.write(`${error.message}\n`);
  });
  return child;
}

function runBombadil(binary, port, origin) {
  const tracePath = path.join(outputDir, 'trace.bin');
  return spawn(binary, [
    'browser', 'test-external',
    '--remote-debugger', `http://127.0.0.1:${port}`,
    '--time-limit', timeLimit(),
    '--exit-on-violation',
    '--output-path', tracePath,
    '--output-path-overwrite',
    '--width', '1366',
    '--height', '768',
    origin,
    specPath
  ], {stdio: 'inherit'});
}

function finish(code) {
  if (stopping) {
    return;
  }
  stopping = true;
  stopChild(explorerChild);
  stopChild(electronChild);
  setTimeout(() => {
    if (electronChild && electronChild.exitCode == null) {
      electronChild.kill('SIGKILL');
    }
    removeUserData();
    process.exit(code);
  }, 400);
}

async function main() {
  assertDist();
  fs.mkdirSync(outputDir, {recursive: true});
  const binary = bombadilBinary();
  const version = commandOutput(binary, ['--version']);
  if (version.indexOf('0.8.1') === -1) {
    throw new Error(
      version
        ? `Bombadil must be 0.8.1, got: ${version}`
        : 'Bombadil is not installed. Run e2e/bombadil/install.sh.'
    );
  }
  const beforeProfile = profileStamp();
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-bombadil-'));
  assertThrowaway(userData);
  const port = await freePort();
  electronChild = launchElectron(port);
  const page = await waitForTill(port);
  const origin = fileOrigin(page.url);
  const limitMs = durationMs(timeLimit());
  const watchdog = setTimeout(() => {
    console.error(`Bombadil exceeded ${timeLimit()} plus 90s. Stopping.`);
    finish(124);
  }, limitMs + 90000);
  const exitCode = await new Promise((resolve, reject) => {
    explorerChild = runBombadil(binary, port, origin);
    explorerChild.on('error', reject);
    explorerChild.on('exit', (code, signal) => {
      clearTimeout(watchdog);
      resolve(signal ? 1 : (code == null ? 1 : code));
    });
  });
  stopChild(electronChild);
  await delay(300);
  assertProfileUntouched(beforeProfile);
  const written = writeReports(binary, {
    version,
    exitCode,
    timeLimit: timeLimit(),
    pageUrl: page.url,
    origin
  });
  process.stdout.write(written.report);
  removeUserData();
  process.exit(exitCode);
}

process.on('SIGINT', () => finish(130));
process.on('SIGTERM', () => finish(143));

main().catch(error => {
  console.error(error.message);
  try {
    writeReports(bombadilBinary(), {
      version: '',
      exitCode: 1,
      timeLimit: timeLimit(),
      pageUrl: '',
      origin: ''
    });
  } catch (reportError) {
    console.error(reportError.message);
  }
  finish(1);
});
