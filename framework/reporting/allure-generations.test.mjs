import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject, writeAllureFixture } from '../security/validation-fixture.mjs';

test('Allure readers select only intact completed generations and retain legacy and earlier reports', async () => {
  const { root, load } = syntheticProject({}, { linkDependencies: false });
  const { begin, complete, resolveReport } = (await load('reporting/allure-generations.cjs')).default;
  const reports = join(root, 'artifacts', 'runs', 'run-20261212T204906203Z-' + 'a'.repeat(32), 'reports');
  const legacy = join(reports, 'allure');
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, 'index.html'), 'legacy report');
  assert.equal(resolveReport(reports), legacy);

  const first = begin(reports);
  writeAllureFixture(first, 'previous');
  complete(reports, first);
  const active = begin(reports);
  writeAllureFixture(active, 'in progress');
  assert.equal(resolveReport(reports), first);
  writeFileSync(active + '.done', '{"schema":1,', { flag: 'wx' });
  assert.equal(resolveReport(reports), first);

  const next = begin(reports);
  writeAllureFixture(next, 'finished');
  complete(reports, next);
  assert.equal(resolveReport(reports), next);
  assert.match(readFileSync(join(first, 'index.html'), 'utf8'), /previous/);
  writeFileSync(join(next, 'assets/report.js'), 'changed content');
  assert.equal(resolveReport(reports), first);

  const incomplete = begin(reports);
  writeFileSync(join(incomplete, 'index.html'), 'standalone index');
  assert.throws(() => complete(reports, incomplete), /missing an index dependency.*retained/);
  assert.equal(existsSync(incomplete + '.done'), false);
  assert.equal(resolveReport(reports), first);

  const gate = join(root, 'artifacts', 'quality-gates', 'gate-' + 'b'.repeat(32));
  const smoke = join(gate, 'smoke', 'reports');
  const regression = join(gate, 'regression', 'reports');
  const completedStage = begin(smoke);
  writeAllureFixture(completedStage, 'Smoke');
  complete(smoke, completedStage);
  mkdirSync(regression, { recursive: true });
  cpSync(join(smoke, 'allure-generations'), join(regression, 'allure-generations'), { recursive: true });
  assert.equal(resolveReport(smoke), completedStage);
  assert.equal(resolveReport(regression), null);
  assert.throws(() => complete(regression, completedStage), /outside the selected execution/);
});
