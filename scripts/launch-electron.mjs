#!/usr/bin/env node
/**
 * Cross-platform Electron launcher that strips ELECTRON_RUN_AS_NODE
 * (which some IDEs/harnesses inject into child terminals) before spawning Electron.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBin = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const args = process.argv.slice(2);
const child = spawn(electronBin, args.length ? args : ['.'], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
