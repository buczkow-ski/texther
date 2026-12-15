#!/usr/bin/env node
// spec: BUILD_AND_INSTALL §3.2 — Toggle Adobe CSXS.12 PlayerDebugMode on Windows (reg.exe) & macOS (defaults)
import { execFileSync } from 'node:child_process';
import { platform } from 'node:os';

const mode = process.argv[2] === 'off' ? '0' : '1';
const versions = ['11', '12'];

if (platform() === 'win32') {
  for (const v of versions) {
    execFileSync(
      'reg',
      ['add', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', mode, '/f'],
      { stdio: 'inherit' },
    );
  }
} else if (platform() === 'darwin') {
  for (const v of versions) {
    execFileSync('defaults', ['write', `com.adobe.CSXS.${v}`, 'PlayerDebugMode', mode], { stdio: 'inherit' });
  }
} else {
  console.log(`player-debug-mode: unsupported OS ${platform()}`);
}

console.log(`player-debug-mode: set CSXS.11/12 PlayerDebugMode=${mode}`);
