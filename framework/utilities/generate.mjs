import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const slug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const applicationId = /^[a-z][a-z0-9_-]{0,63}$/;
const reservedPath = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const reservedIdentifier = new Set((
  'arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally ' +
  'for function if implements import in instanceof interface let module new null package private protected public require return ' +
  'static super switch this throw true try typeof var void while with yield exports'
).split(' '));

const templates = {
  test: ['tests', '.spec.ts', ({ title }) => `import { expect, test } from '@playwright/test';

test.fixme('${title}', { tag: '@regression' }, () => {
  // TODO: Add the scenario steps and meaningful web-first assertions before enabling it.
  expect(false, 'Complete this scenario before enabling it.').toBe(true);
});
`],
  page: ['pages', '.page.ts', ({ pascal }) => `import type { Page } from '@playwright/test';

export class ${pascal}Page {
  constructor(readonly page: Page) {}

  // TODO: Add typed locators and page actions. Resolve this application's URL before navigating.
}
`],
  component: ['components', '.component.ts', ({ pascal }) => `import type { Locator } from '@playwright/test';

export class ${pascal}Component {
  constructor(readonly root: Locator) {}

  // TODO: Scope child locators and component actions to root.
}
`],
  fixture: ['fixtures', '.fixture.ts', () => `import { test as base } from '@playwright/test';

// TODO: Define the application fixture types and pass them to base.extend<YourFixtures>().
// Use Playwright's built-in page and keep page objects scoped to the test.
export const test = base.extend({});

export { expect } from '@playwright/test';
`],
  flow: ['business-flows', '.flow.ts', ({ pascal }) => `export async function run${pascal}(): Promise<never> {
  // TODO: Accept the relevant page objects or components and compose their actions.
  throw new Error('Implement this business flow before using it.');
}
`],
  data: ['test-data', '.json', () => '{}\n'],
  utility: ['utilities', '.ts', ({ camel }) => `export function ${camel}(): never {
  // TODO: Define typed inputs, implement the utility and return the result.
  throw new Error('Implement this utility before using it.');
}
`],
};

const help = `Usage: npm run generate -- --type=<type> --app=<application-id> --name=<file-name> [--dry-run]
Types: ${Object.keys(templates).join(', ')}
Use a lowercase application ID and a kebab-case file name. Use --help on its own.`;

class GenerationError extends Error {}

function fail(message) {
  throw new GenerationError(message);
}

function options(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, tokens: true, options: {
      type: { type: 'string' }, app: { type: 'string' }, name: { type: 'string' }, 'dry-run': { type: 'boolean' },
    } });
  } catch {
    fail('Use --type, --app, --name and optionally --dry-run. Run npm run generate -- --help for examples.');
  }
  const { values, tokens } = parsed;
  if (new Set(tokens.map(token => token.name)).size !== tokens.length ||
      tokens.some(token => token.kind !== 'option') || !values.type || !values.app || !values.name) {
    fail('Specify --type, --app and --name exactly once. Use --dry-run at most once.');
  }
  if (!Object.hasOwn(templates, values.type)) fail('Choose a supported type: ' + Object.keys(templates).join(', ') + '.');
  if (!applicationId.test(values.app) || reservedPath.test(values.app) || values.app === 'all') {
    fail('Choose a 1–64 character application ID starting with a lowercase letter. Use lowercase letters, digits, hyphens or underscores, and avoid all and reserved filenames.');
  }
  if (values.name.length > 64 || !slug.test(values.name) || reservedPath.test(values.name)) {
    fail('File names must be 1–64 lowercase kebab-case characters, start with a letter and avoid reserved filenames.');
  }
  return values;
}

function verifyDirectory(directory) {
  const entry = lstatSync(directory, { throwIfNoEntry: false });
  if (entry && (!entry.isDirectory() || entry.isSymbolicLink() || realpathSync(directory) !== directory)) {
    fail('The target path must use real directories without symbolic links or junctions.');
  }
  return Boolean(entry);
}

function prepareDirectories(root, segments, create) {
  let directory = root;
  for (const segment of segments) {
    directory = join(directory, segment);
    if (!verifyDirectory(directory) && create) {
      try {
        mkdirSync(directory);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      if (!verifyDirectory(directory)) fail('The target directory disappeared during generation.');
    }
  }
  return directory;
}

function projectBrand(root) {
  // Read simple literal branding only. Setup and application config code are never executed here.
  try {
    const directory = join(root, 'config');
    if (!verifyDirectory(directory)) return '';
    const file = join(directory, 'project.config.ts');
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (!entry?.isFile() || entry.nlink !== 1 || entry.size > 128 * 1024) return '';
    const source = readFileSync(file, 'utf8');
    return /^\s*brand\s*:\s*(['"])([A-Za-z0-9][A-Za-z0-9 ._-]{0,79})\1/m.exec(source)?.[2] ??
      /^\s*const\s+brand\s*=\s*(['"])([A-Za-z0-9][A-Za-z0-9 ._-]{0,79})\1\s*;/m.exec(source)?.[2] ?? '';
  } catch {
    return '';
  }
}

export function generate(args, root = projectRoot) {
  if (args.length === 1 && args[0] === '--help') return help;
  const { type, app, name, 'dry-run': dryRun } = options(args);
  const words = name.split('-');
  const capitalized = words.map(word => word[0].toUpperCase() + word.slice(1));
  const pascal = capitalized.join('');
  const camel = words[0] + capitalized.slice(1).join('');
  if (type === 'utility' && reservedIdentifier.has(camel)) {
    fail('Choose a utility name that produces a valid TypeScript function name, such as format-value.');
  }
  const [group, extension, render] = templates[type];
  const filename = name + extension;
  const segments = ['automation', group, app];
  const canonicalRoot = realpathSync(root);
  const directory = prepareDirectories(canonicalRoot, segments, false);
  const target = join(directory, filename);
  const relative = [...segments, filename].join('/');
  if (lstatSync(target, { throwIfNoEntry: false })) {
    fail(`Target already exists: ${relative}. Choose a different name.`);
  }
  if (!dryRun) {
    prepareDirectories(canonicalRoot, segments, true);
    try {
      writeFileSync(target, render({ pascal, camel, title: capitalized.join(' ') }), { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      fail(`Target already exists: ${relative}. Choose a different name.`);
    }
  }
  const brand = projectBrand(canonicalRoot);
  return [
    brand ? `${brand} code scaffolding` : 'Automation code scaffolding',
    `Type · ${type}`, `Application · ${app}`, `File · ${filename}`, `Target · ${relative}`,
    dryRun ? 'Status · Dry run. No files created.' : 'Status · Generated.',
    dryRun ? 'Next · Remove --dry-run to generate the file.' :
      'Next · Complete the scaffold. To select a new application by ID, register its test directory and URL mapping in config/project.config.ts.',
    ...(!dryRun && type === 'test' ? ['Replace test.fixme with test after implementing the steps and assertions.'] : []),
  ].join('\n');
}

if (import.meta.main) {
  try {
    console.log(generate(process.argv.slice(2)));
  } catch (error) {
    console.error(`Generation failed. ${error instanceof GenerationError ? error.message :
      'Check the target directory and its permissions, then try again.'}`);
    process.exitCode = 1;
  }
}
