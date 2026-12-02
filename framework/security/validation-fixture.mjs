import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import project from '../configuration/project.cjs';

export const repository = 'example/synthetic-project';

export function syntheticProject(overrides = {}) {
  const checkout = fileURLToPath(new URL('../../', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'framework-validation-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(resolve(checkout, 'framework'), join(root, 'framework'), {
    recursive: true,
    filter: path => !path.endsWith('.test.mjs') && !path.endsWith('.test.cjs'),
  });
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'automation'));
  // Resolve the installed reporter dependencies without copying application files.
  symlinkSync(resolve(checkout, 'node_modules'), join(root, 'node_modules'), 'junction');
  writeFileSync(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({
    ...project.settings,
    name: 'Synthetic Project', brand: 'Synthetic', brandMark: 'SP',
    description: 'Synthetic execution results', titleLines: ['Synthetic', 'Project'],
    homeUrl: 'https://example.invalid/', repository, previewPath: '/synthetic-project/', links: [],
    environments: {
      qa: { baseURL: 'https://qa.example.invalid/' },
      uat: { baseURL: 'https://uat.example.invalid/' },
    },
    suitePreflight: undefined,
    publication: { policy: 'automation/synthetic-policy.mjs', repository, environment: 'qa' },
    ...overrides,
  }));
  writeFileSync(join(root, 'automation/synthetic-policy.mjs'), `export default {
    publicRegistrationInputs: () => ({ email: 'runner@example.invalid', password: 'disposable-synthetic' }),
    publicSuiteInputs: () => ({ QA_PUBLIC_TOKEN: 'fixture-public-token' }),
    demoCredentialsApproved: () => false,
    isPublicFillApproved: () => false,
    publicRuntimeRecord: record => record.data.resourceId === 'record-100' ? record : null,
    isPublicRuntimeExport: () => false,
    runtimeLabel: () => 'Runtime JSON',
    isApprovedPhone: () => false,
    hasDemoCredential: () => false,
    invoiceAttachmentName: 'Synthetic PDF',
    invoiceFingerprint: 'a'.repeat(64),
    invoiceText: ['Synthetic PDF'],
    approvedHosts: new Set(),
    approvedEmails: new Set(),
    privateInvoiceName: /^synthetic[.]pdf$/,
    diagnostics: new Map([
      ['Record lifecycle', { file: 'records/lifecycle.spec.ts', id: 'CASE-1' }],
      ['Create record', { file: 'records/create.spec.ts', id: 'CASE-2' }],
      ['Update record', { file: 'records/update.spec.ts', id: 'CASE-3' }],
      ['Read record', { file: 'records/read.spec.ts', id: 'CASE-4' }],
      ['Delete record', { file: 'records/delete.spec.ts', id: 'CASE-5' }],
    ]),
  };`);
  return {
    root,
    load: path => import(pathToFileURL(join(root, 'framework', path)).href),
  };
}

