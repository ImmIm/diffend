#!/usr/bin/env node
// core/bin/diffend-serve.mjs
// diffend localhost collector. Node >= 18, ZERO third-party dependencies.
// Serves the quiz HTML on 127.0.0.1:<random free port>, opens the default
// browser, blocks until the page POSTs /submit (or --timeout elapses), writes
// results.json to --out, prints its absolute path on stdout, exits 0.
// Agent-agnostic: everything arrives via argv; no CLAUDE_* env vars.

import http from 'node:http';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const EXIT = { OK: 0, ERROR: 1, USAGE: 2, TIMEOUT: 3 };
const MAX_BODY = 10 * 1024 * 1024; // 10 MB cap on POST body (DoS guard)

// ---------- arg parsing (hand-rolled; no deps) ----------
function parseArgs(argv) {
  const a = { quiz: null, out: null, timeout: 900, port: 0, probe: false, noOpen: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    switch (t) {
      case '--quiz':    a.quiz = argv[++i]; break;
      case '--out':     a.out = argv[++i]; break;
      case '--timeout': a.timeout = Number(argv[++i]); break;
      case '--port':    a.port = Number(argv[++i]); break;
      case '--probe':   a.probe = true; break;
      case '--no-open': a.noOpen = true; break;
      case '-h':
      case '--help':    a.help = true; break;
      default:          die(EXIT.USAGE, `unknown argument: ${t}`);
    }
  }
  return a;
}

function die(code, msg) {
  if (msg) process.stderr.write(`diffend-serve: ${msg}\n`);
  process.exit(code);
}

function usage() {
  process.stderr.write(
    'usage: diffend-serve --quiz <path.html> --out <results.json> ' +
    '[--timeout <s>] [--port <n>] [--no-open]\n' +
    '       diffend-serve --probe\n'
  );
}

// ---------- browser open / probe ----------
function isWSL() {
  return process.platform === 'linux' && /microsoft/i.test(os.release());
}

// Is `cmd` resolvable on PATH? Fixed literal args only (no user input).
function onPath(cmd) {
  try {
    if (process.platform === 'win32') {
      return spawnSync('where', [cmd], { stdio: 'ignore' }).status === 0;
    }
    return spawnSync('sh', ['-c', `command -v ${cmd} >/dev/null 2>&1`], { stdio: 'ignore' }).status === 0;
  } catch { return false; }
}

// True if a local browser can plausibly be launched. Fast + side-effect-free.
function canOpenBrowser() {
  const p = process.platform;
  if (p === 'darwin') return true;            // `open` always present; GUI assumed
  if (p === 'win32') return true;             // cmd `start` always present
  if (isWSL()) return onPath('wslview') || onPath('explorer.exe') || onPath('cmd.exe');
  // native Linux/other: need a display server AND an opener
  const hasDisplay = !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  return hasDisplay && onPath('xdg-open');
}

function manualOpen(url) {
  process.stdout.write(`Open this URL in your browser to take the quiz:\n${url}\n`);
}

// Fire-and-forget browser open. On any failure, fall back to printing the URL.
function openBrowser(url) {
  const p = process.platform;
  let cmd, args;
  if (p === 'darwin') { cmd = 'open'; args = [url]; }
  else if (p === 'win32') { cmd = process.env.ComSpec || 'cmd.exe'; args = ['/c', 'start', '', url]; }
  else if (isWSL()) {
    if (onPath('wslview')) { cmd = 'wslview'; args = [url]; }
    else { cmd = 'explorer.exe'; args = [url]; } // exits nonzero even on success — we ignore exit
  } else { cmd = 'xdg-open'; args = [url]; }

  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => manualOpen(url)); // ENOENT etc. -> manual fallback
    child.unref();
  } catch { manualOpen(url); }
}

// ---------- main ----------
const args = parseArgs(process.argv.slice(2));

if (args.help) { usage(); process.exit(EXIT.OK); }

if (args.probe) {
  process.exit(canOpenBrowser() ? EXIT.OK : EXIT.ERROR);
}

if (!args.quiz) { usage(); die(EXIT.USAGE, 'missing --quiz <path.html>'); }
if (!args.out)  { usage(); die(EXIT.USAGE, 'missing --out <results.json>'); }
if (!Number.isFinite(args.timeout) || args.timeout <= 0) {
  die(EXIT.USAGE, '--timeout must be a positive number of seconds');
}

const quizPath = resolve(args.quiz);
const outPath  = resolve(args.out);

let html;
try {
  html = readFileSync(quizPath);
} catch {
  die(EXIT.ERROR, `cannot read quiz file: ${quizPath}`);
}

let finished = false;
function shutdown(code) {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  try { server.close(); } catch {}
  process.exit(code);
}

const server = http.createServer((req, res) => {
  // Loopback-only guard (defense in depth; we already bind 127.0.0.1).
  const ra = req.socket.remoteAddress || '';
  if (!(ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1')) {
    res.writeHead(403).end('forbidden');
    return;
  }

  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  if (req.method === 'GET' && req.url === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  if (req.method === 'POST' && req.url === '/submit') {
    let size = 0;
    const chunks = [];
    let aborted = false;
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > MAX_BODY) { aborted = true; res.writeHead(413).end('payload too large'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"invalid JSON"}'); // keep serving; let the page retry
        return;
      }
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.answers)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"expected results.json with an answers[] array"}');
        return;
      }
      if (!parsed.submitted) parsed.submitted = new Date().toISOString();
      try {
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, JSON.stringify(parsed, null, 2));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"could not write results file"}');
        process.stderr.write(`diffend-serve: write failed: ${e.message}\n`);
        return; // keep serving; a retry may succeed
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}', () => {
        // Flush 200 to the browser BEFORE exiting; then emit the machine-readable
        // success line: the bare absolute results path on stdout.
        process.stdout.write(`${outPath}\n`);
        process.stderr.write('diffend-serve: results written; exiting\n');
        shutdown(EXIT.OK);
      });
      return;
    });
    return;
  }

  res.writeHead(404).end('not found');
});

server.on('error', (e) => die(EXIT.ERROR, `server error: ${e.message}`)); // e.g. EADDRINUSE on --port

const timer = setTimeout(() => {
  process.stderr.write(`diffend-serve: quiz abandoned (timeout after ${args.timeout}s)\n`);
  shutdown(EXIT.TIMEOUT);
}, args.timeout * 1000);

process.on('SIGINT',  () => shutdown(EXIT.TIMEOUT));
process.on('SIGTERM', () => shutdown(EXIT.TIMEOUT));

server.listen(args.port, '127.0.0.1', () => {
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  process.stdout.write(`${url}\n`);                       // URL first (always visible / manual open)
  process.stderr.write(`diffend-serve: serving quiz on ${url} (timeout ${args.timeout}s)\n`);
  if (args.noOpen || process.env.DIFFEND_NO_OPEN) manualOpen(url);
  else openBrowser(url);
});
