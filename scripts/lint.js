import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const roots = ['src', 'test', 'scripts'];
const files = [];

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await collect(path);
    } else if (entry.isFile() && path.endsWith('.js')) {
      files.push(path);
    }
  }
}

for (const root of roots) {
  await collect(root);
}

files.sort();
let failures = 0;
for (const file of files) {
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    process.stderr.write(check.stderr || check.stdout);
    failures += 1;
    continue;
  }

  if (file.startsWith('src\\') || file.startsWith('src/')) {
    const source = await readFile(file, 'utf8');
    for (const [pattern, message] of [
      [/\bdebugger\s*;/, 'debugger statements are not allowed in production modules'],
      [/\bconsole\.log\s*\(/, 'console.log can corrupt the stdio MCP transport'],
    ]) {
      if (pattern.test(source)) {
        process.stderr.write(`${file}: ${message}\n`);
        failures += 1;
      }
    }
  }
}

if (failures > 0) {
  process.stderr.write(`Lint failed with ${failures} issue(s).\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`Lint passed for ${files.length} JavaScript files.\n`);
}
