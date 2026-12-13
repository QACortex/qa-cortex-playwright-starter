import { spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';

export function validationConcurrency(parallelism = availableParallelism()) {
  return Math.min(4, Math.max(1, parallelism - 1));
}

if (import.meta.main) {
  const parallelism = availableParallelism();
  const concurrency = validationConcurrency(parallelism);
  console.log(`Framework validation uses up to ${concurrency} concurrent test files (${parallelism} available logical processors).`);
  const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
}
