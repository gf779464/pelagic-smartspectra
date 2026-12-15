#!/usr/bin/env node
/**
 * Cross-platform Electron launcher that:
 *   1. Strips ELECTRON_RUN_AS_NODE (injected by some IDEs/harnesses)
 *   2. Drops socks5 ALL_PROXY when an HTTP/HTTPS proxy is also present,
 *      preventing libcurl TLS auth stalls inside the native SmartSpectra shim.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBin = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (env.ALL_PROXY && env.ALL_PROXY.startsWith('socks') && (env.HTTPS_PROXY || env.https_proxy)) {
  delete env.ALL_PROXY;
  delete env.all_proxy;
  if (env.HTTPS_PROXY && !env.https_proxy) env.https_proxy = env.HTTPS_PROXY;
  if (env.HTTP_PROXY && !env.http_proxy) env.http_proxy = env.HTTP_PROXY;
}

const args = process.argv.slice(2);
const child = spawn(electronBin, args.length ? args : ['.'], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
