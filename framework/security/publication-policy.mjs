import { pathToFileURL } from 'node:url';
import project from '../configuration/project.cjs';

async function loadPublicationPolicy() {
  const path = project.policyPath();
  if (!path) return null;
  try {
    const { default: policy } = await import(pathToFileURL(path).href);
    const callbacks = ['publicRegistrationInputs', 'demoCredentialsApproved', 'isPublicFillApproved',
      'publicRuntimeRecord', 'isPublicRuntimeExport', 'runtimeLabel',
      'isApprovedPhone', 'hasDemoCredential'];
    if (!policy || !callbacks.every(key => typeof policy[key] === 'function') ||
        (policy.publicSuiteInputs !== undefined && typeof policy.publicSuiteInputs !== 'function') ||
        typeof policy.invoiceAttachmentName !== 'string' || !policy.invoiceAttachmentName.trim() ||
        !/^[a-f0-9]{64}$/.test(policy.invoiceFingerprint ?? '') || !Array.isArray(policy.invoiceText) ||
        !policy.invoiceText.length || !policy.invoiceText.every(value => typeof value === 'string' || value instanceof RegExp) ||
        !(policy.diagnostics instanceof Map) || !(policy.approvedHosts instanceof Set) ||
        !(policy.approvedEmails instanceof Set) || !(policy.privateInvoiceName instanceof RegExp)) return null;
    return policy;
  } catch {
    return null;
  }
}

export const publicationPolicy = await loadPublicationPolicy();

