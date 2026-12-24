import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const testFiles = (await readdir('test', { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith('.test.js'))
  .map((entry) => join('test', entry.name))
  .sort();

if (testFiles.length === 0) {
  process.stderr.write('No test/*.test.js files were found.\n');
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, [
    '--test',
    '--test-concurrency=2',
    ...process.argv.slice(2),
    ...testFiles,
  ], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}
