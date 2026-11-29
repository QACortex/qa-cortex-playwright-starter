# Coding standards

[Back to the README](../README.md)

## Files and TypeScript

- Use named exports and PascalCase for page objects and components.
- Use kebab-case file names ending in `.page.ts`, `.component.ts`, and `.spec.ts` for the corresponding roles.
- Use camelCase for methods, two-space indentation, semicolons, and explicit return types for page and component methods.
- Organize classes with short section comments for locators, the constructor, dynamic locators, actions, data extraction, business flows, and verification where those sections apply.
- Keep locator properties private and readonly. Initialize static locators in the constructor. See [Page Object Model](page-object-model.md) for examples.

## Tests and assertions

Prefer role and label locators scoped to the owning region, table, or dialog. Inspect the rendered application first. Use an exact product or order identifier to select a row. Use stable attributes where the rendered DOM has no distinct accessible equivalent.

Use native actions such as `fill()`, `setChecked()`, and `selectOption()`. Prefer Playwright's web-first assertions over fixed delays. Put reusable UI verification in pages and components, and keep expected business calculations in the spec. Use `test.step()` for meaningful stages and the per-attempt output path for files. Keep test contexts independent and keep credentials and generated output out of Git.

Run `npx tsc --noEmit` and `npx playwright test --list` before executing a changed scenario.

## Optional test tagging

The current shopping spec has no tags. The following is a reference for suites that adopt tags.

Use lowercase tags beginning with `@`. Use `@smoke` for critical paths, `@sanity` for targeted checks, `@regression` for broader coverage, `@e2e` for complete workflows, `@negative` for rejection and error handling, and `@wip` for work in progress. A test can have several tags and inherits its suite's tags.

```typescript
test.describe('Checkout', { tag: '@e2e' }, () => {
  test('accepts valid payment', { tag: ['@smoke', '@sanity'] }, async () => {
    // Exercise the critical checkout path.
  });
  test('rejects an expired card', { tag: ['@regression', '@negative', '@wip'] }, async () => {
    // Exercise the payment error path.
  });
});
```

Playwright 1.65.1 supports top-level `tag` for the entire run. It has no per-project `tag` property. Set `grep: /@smoke\b/` on a browser project to limit it to smoke tests, or use its `grepInvert` to exclude tags. Use `--project=chromium` to select the project itself.
