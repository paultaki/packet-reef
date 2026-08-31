#!/usr/bin/env node
// npx packet-reef — start the reef and open the browser.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { platform } from 'node:os';

if (platform() !== 'darwin') {
  console.error('Packet Reef needs macOS (it reads traffic via the built-in nettop).');
  console.error('A cross-platform demo mode is planned — watch the repo.');
  process.exit(1);
}
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const child = spawn(process.execPath, [server], { stdio: 'inherit' });
const port = process.env.PORT ?? 7333;
setTimeout(() => spawn('open', [`http://localhost:${port}`]), 1500);
child.on('exit', (code) => process.exit(code ?? 0));
