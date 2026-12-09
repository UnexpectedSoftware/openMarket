'use strict';

const {spawn, spawnSync} = require('child_process');

/** First line required on every added .sql file. */
const SYNTHETIC_FIXTURE_HEADER = '-- SYNTHETIC FIXTURE: generated, contains no real shop data';

/** File-size limit. "Over 1 MB" means larger than 1024 * 1024 bytes. */
const ONE_MB = 1024 * 1024;

const DUMP_LINE_PREFIXES = ['-- MySQL dump', '-- Server version'];

const FORBIDDEN_SUFFIXES = ['.sql.gz', '.sql', '.dump', '.sqlite', '.db', '.csv'];

const LONG_LINE = 8192;

/**
 * Decide whether a diff introduces shop data.
 * Pure: file lists and contents in, violation messages out.
 *
 * @param {{
 *   addedFiles?: Array<{path: string, content?: string, size?: number, firstLine?: string}>,
 *   addedLines?: Array<{path: string, line: string}>
 * }} [diff]
 * @returns {string[]}
 */
function evaluateRealDataGuard(diff) {
  const input = diff ? diff : {};
  const violations = [];
  listOf(input.addedFiles).forEach(file => violations.push(...violationsForAddedFile(file)));
  listOf(input.addedLines).forEach(entry => pushDumpViolation(violations, entry));
  return violations;
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

function pushDumpViolation(violations, entry) {
  const violation = dumpHeaderViolation(normalizePath(entry.path), entry.line);
  if (violation) violations.push(violation);
}

/**
 * @param {string} text NUL-separated `git diff --name-status -z` output
 * @returns {string[]} paths added in the diff (adds, copies, renames)
 */
function parseNameStatus(text) {
  const parts = nameStatusParts(text);
  const added = [];
  let index = 0;
  while (index < parts.length) {
    index = readNameStatusRecord(parts, index, added);
  }
  return added;
}

function nameStatusParts(text) {
  const parts = String(text).split('\0');
  if (parts.length === 0) return parts;
  if (parts[parts.length - 1] !== '') return parts;
  parts.pop();
  return parts;
}

function readNameStatusRecord(parts, index, added) {
  const status = parts[index];
  if (!status) return index + 1;
  if (isRenameOrCopy(status[0])) return takeRenamedPath(parts, index, added);
  if (status[0] === 'A') return takeAddedPath(parts, index, added);
  return index + 2;
}

function isRenameOrCopy(code) {
  return code === 'R' || code === 'C';
}

function takeRenamedPath(parts, index, added) {
  pushPath(added, parts[index + 2]);
  return index + 3;
}

function takeAddedPath(parts, index, added) {
  pushPath(added, parts[index + 1]);
  return index + 2;
}

/**
 * Added lines in a unified diff that start with a dump header.
 * @param {string} diffText
 * @returns {Array<{path: string, line: string}>}
 */
function parseDumpHeaders(diffText) {
  const state = emptyDiffState();
  String(diffText).split('\n').forEach(line => consumeDiffLine(state, line));
  return state.added;
}

/**
 * @param {{base: string, cwd?: string}} options
 * @returns {Promise<string[]>}
 */
function scan(options) {
  const cwd = options.cwd || process.cwd();
  return collectDiff(options.base, cwd).then(evaluateRealDataGuard);
}

function violationsForAddedFile(file) {
  const filePath = normalizePath(file.path);
  return forbiddenViolation(filePath)
    .concat(headerViolationList(filePath, file))
    .concat(sizeViolation(filePath, file))
    .concat(contentDumpViolations(filePath, file));
}

function forbiddenViolation(filePath) {
  if (!isForbiddenDataFile(filePath)) return [];
  return [`forbidden shop data file: ${filePath}`];
}

function headerViolationList(filePath, file) {
  const header = sqlHeaderViolation(filePath, file);
  if (!header) return [];
  return [header];
}

function sizeViolation(filePath, file) {
  const size = fileSize(file);
  if (size <= ONE_MB) return [];
  if (isLargeFileAllowed(filePath)) return [];
  return [`file over 1 MB: ${filePath} (${size} bytes)`];
}

function sqlHeaderViolation(filePath, file) {
  if (!filePath.endsWith('.sql')) return null;
  if (firstLineOf(file) === SYNTHETIC_FIXTURE_HEADER) return null;
  return `sql file missing synthetic fixture header: ${filePath}`;
}

function contentDumpViolations(filePath, file) {
  if (typeof file.content !== 'string') return [];
  return contentLines(file.content)
    .map(line => dumpHeaderViolation(filePath, line))
    .filter(Boolean);
}

function dumpHeaderViolation(filePath, line) {
  const text = stripCarriage(line);
  if (!isDumpHeaderLine(text)) return null;
  return `dump header in ${filePath}: ${preview(text)}`;
}

function isDumpHeaderLine(line) {
  return DUMP_LINE_PREFIXES.some(prefix => line.startsWith(prefix));
}

function isForbiddenDataFile(filePath) {
  if (isAllowlistedSqlFixture(filePath)) return false;
  const name = filePath.split('/').pop();
  return hasForbiddenSuffix(name) || isInsideIgnoredDirectory(filePath);
}

function isAllowlistedSqlFixture(filePath) {
  return /^src\/itest\/legacy\/fixtures\/[^/]+\.sql$/.test(filePath);
}

function hasForbiddenSuffix(name) {
  if (name.includes('.sqlite-')) return true;
  return FORBIDDEN_SUFFIXES.some(suffix => name.endsWith(suffix));
}

function isInsideIgnoredDirectory(filePath) {
  const parents = filePath.split('/').slice(0, -1);
  return parents.includes('dumps') || parents.includes('backups');
}

function isLargeFileAllowed(filePath) {
  if (filePath.startsWith('docs/design/')) return true;
  return /^e2e\/[^/]+-snapshots\//.test(filePath);
}

function fileSize(file) {
  if (typeof file.size === 'number') return file.size;
  if (typeof file.content === 'string') return Buffer.byteLength(file.content);
  return 0;
}

function firstLineOf(file) {
  if (typeof file.firstLine === 'string') return stripCarriage(file.firstLine);
  if (typeof file.content !== 'string') return '';
  const newline = file.content.indexOf('\n');
  const raw = newline === -1 ? file.content : file.content.slice(0, newline);
  return stripCarriage(raw);
}

function contentLines(content) {
  const parts = content.split('\n');
  if (content.endsWith('\n')) parts.pop();
  return parts.map(stripCarriage);
}

function stripCarriage(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function preview(line) {
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

function normalizePath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
}

function pushPath(added, filePath) {
  if (filePath) added.push(filePath);
}

function emptyDiffState() {
  return {path: null, inHunk: false, added: []};
}

function consumeDiffLine(state, line) {
  if (applyDiffHeader(state, line)) return;
  recordDumpLine(state, line);
}

function applyDiffHeader(state, line) {
  if (line.startsWith('diff --git ')) return resetDiffFile(state);
  if (line.startsWith('+++ ')) return setDiffPath(state, line);
  if (line.startsWith('@@')) return markHunk(state);
  return false;
}

function resetDiffFile(state) {
  state.path = null;
  state.inHunk = false;
  return true;
}

function setDiffPath(state, line) {
  state.path = pathFromPlusHeader(line);
  return true;
}

function markHunk(state) {
  state.inHunk = true;
  return true;
}

function recordDumpLine(state, line) {
  if (!isAddedHunkLine(state, line)) return;
  const content = stripCarriage(line.slice(1));
  if (!isDumpHeaderLine(content)) return;
  state.added.push({path: state.path, line: content});
}

function isAddedHunkLine(state, line) {
  if (!state.inHunk) return false;
  if (!state.path) return false;
  return line.startsWith('+');
}

function pathFromPlusHeader(line) {
  const rest = unquoteGit(line.slice(4));
  if (rest === '/dev/null') return null;
  if (rest.startsWith('b/')) return rest.slice(2);
  return rest;
}

function unquoteGit(text) {
  if (!(text.startsWith('"') && text.endsWith('"'))) return text;
  return text.slice(1, -1).replace(/\\(\\|n|t|b|"|[0-7]{1,3})/g, (_, seq) => gitEscape(seq));
}

const GIT_ESCAPES = {n: '\n', t: '\t', b: '\b', '"': '"', '\\': '\\'};

function gitEscape(seq) {
  const known = GIT_ESCAPES[seq];
  if (known !== undefined) return known;
  return String.fromCharCode(parseInt(seq, 8));
}

function collectDiff(baseRef, cwd) {
  const base = mergeBase(baseRef, cwd);
  const addedFiles = parseNameStatus(git(['diff', '--cached', '--name-status', '-z', base], cwd))
    .map(filePath => addedFileRecord(filePath, cwd));
  return streamDumpHeaders(base, cwd).then(addedLines => ({addedFiles, addedLines}));
}

function addedFileRecord(filePath, cwd) {
  const record = {path: filePath, size: indexBlobSize(filePath, cwd)};
  if (normalizePath(filePath).endsWith('.sql')) {
    record.firstLine = indexFirstLine(filePath, cwd);
  }
  return record;
}

function mergeBase(ref, cwd) {
  if (!ref || /^0+$/.test(ref)) {
    throw new Error('No usable base. Pass --base <ref>, for example origin/master');
  }
  return git(['merge-base', ref, 'HEAD'], cwd).trim();
}

function indexBlobSize(filePath, cwd) {
  return Number(git(['cat-file', '-s', `:${filePath}`], cwd).trim());
}

function indexFirstLine(filePath, cwd) {
  const result = readBlobPrefix(filePath, cwd);
  return stripCarriage(firstOutputLine(result.stdout));
}

function readBlobPrefix(filePath, cwd) {
  const result = spawnSync('sh', ['-c', 'git cat-file blob ":$1" | head -n 1', 'sh', filePath], {
    cwd,
    encoding: 'utf8',
    maxBuffer: ONE_MB
  });
  if (result.error) throw result.error;
  if (failedWithoutOutput(result)) throw new Error(blobError(result, filePath));
  return result;
}

function failedWithoutOutput(result) {
  return result.status !== 0 && !result.stdout;
}

function blobError(result, filePath) {
  if (result.stderr) return result.stderr.trim();
  return `unable to read ${filePath}`;
}

function firstOutputLine(stdout) {
  const text = stdout ? stdout : '';
  return text.replace(/\n$/, '');
}

function streamDumpHeaders(base, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', gitArgs(['diff', '--cached', '--no-color', '--unified=0', base]), {cwd});
    const state = emptyDiffState();
    const buffer = createLineBuffer(line => consumeDiffLine(state, line));
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => buffer.push(chunk));
    child.stderr.on('data', chunk => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', code => {
      buffer.end();
      if (code !== 0) {
        reject(new Error(stderr.trim() || `git diff exited ${code}`));
        return;
      }
      resolve(state.added);
    });
  });
}

function createLineBuffer(onLine) {
  const buffer = {pending: '', skipping: false, onLine};
  return {
    push(chunk) {
      pushLineChunk(buffer, chunk);
    },
    end() {
      endLineBuffer(buffer);
    }
  };
}

function pushLineChunk(buffer, chunk) {
  if (buffer.skipping) {
    resumeAfterSkippedLine(buffer, chunk);
    return;
  }
  appendCompleteLines(buffer, chunk);
}

function resumeAfterSkippedLine(buffer, chunk) {
  const newline = chunk.indexOf('\n');
  if (newline === -1) return;
  buffer.skipping = false;
  pushLineChunk(buffer, chunk.slice(newline + 1));
}

function appendCompleteLines(buffer, chunk) {
  buffer.pending += chunk;
  let newline = buffer.pending.indexOf('\n');
  while (newline !== -1) {
    buffer.onLine(buffer.pending.slice(0, newline));
    buffer.pending = buffer.pending.slice(newline + 1);
    newline = buffer.pending.indexOf('\n');
  }
  if (buffer.pending.length <= LONG_LINE) return;
  buffer.onLine(buffer.pending.slice(0, LONG_LINE));
  buffer.pending = '';
  buffer.skipping = true;
}

function endLineBuffer(buffer) {
  if (buffer.skipping) return;
  if (!buffer.pending) return;
  buffer.onLine(buffer.pending);
}

function gitArgs(args) {
  return ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicprefix=false'].concat(args);
}

function git(args, cwd) {
  const result = spawnSync('git', gitArgs(args), {cwd, encoding: 'utf8', maxBuffer: ONE_MB});
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error((result.stderr || `git ${args.join(' ')} failed`).trim());
  }
  return result.stdout;
}

function report(violations) {
  if (violations.length === 0) return 'real-data-guard: ok\n';
  return `real-data-guard: failed\n${violations.map(violation => `- ${violation}`).join('\n')}\n`;
}

function readBase(argv) {
  const index = argv.indexOf('--base');
  if (index === -1 || !argv[index + 1]) return null;
  return argv[index + 1];
}

async function main(argv) {
  const base = readBase(argv);
  if (!base) {
    process.stderr.write('usage: real-data-guard.js --base <ref>\n');
    process.exit(2);
  }
  const violations = await scan({base, cwd: process.cwd()});
  process.stdout.write(report(violations));
  if (violations.length > 0) process.exit(1);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  });
}

module.exports = {
  SYNTHETIC_FIXTURE_HEADER,
  ONE_MB,
  evaluateRealDataGuard,
  parseNameStatus,
  parseDumpHeaders,
  createLineBuffer,
  scan
};
