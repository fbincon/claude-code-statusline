import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilerCleanup } from '../checks/compiler-cleanup.ts';

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--dry-run')) {
    throw new Error('Usage: npm run clean [-- --dry-run]');
  }
  const dryRun = args.length === 1;
  const { root, existing } = await compilerCleanup(fileURLToPath(new URL('../../', import.meta.url)));
  for (const { name, directory } of existing) {
    if (!dryRun) rmSync(join(root, name), { recursive: directory, force: true, maxRetries: 3 });
    console.log((dryRun ? 'Would remove ' : 'Removed ') + name);
  }
  if (!existing.length) console.log('No compiled outputs to clean.');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
