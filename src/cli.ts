#!/usr/bin/env node
import { initUsage, runInit } from './install/init.js';

const [command, ...args] = process.argv.slice(2);

if (command === 'init') {
  // Setting the code, not calling exit, lets the output drain.
  process.exitCode = runInit(args, {
    cwd: process.cwd(),
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  });
} else {
  process.stderr.write(`${initUsage}\n`);
  process.exitCode = 2;
}
