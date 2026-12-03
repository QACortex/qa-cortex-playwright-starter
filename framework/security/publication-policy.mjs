import { pathToFileURL } from 'node:url';
import project from '../configuration/project.cjs';

async function loadPublicationPolicy() {
  const path = project.policyPath();
  if (!path) return null;
  try {
    const { default: policy } = await import(pathToFileURL(path).href);
    const callbacks = ['demoCredentialsApproved', 'isPublicFillApproved',
      'publicRuntimeRecord', 'isPublicRuntimeExport',
      'isApprovedPhone', 'hasDemoCredential'];
    const pdf = policy?.pdfProfile;
    const diagnostics = policy?.diagnostics;
    if (!policy || !callbacks.every(key => typeof policy[key] === 'function') ||
        (policy.publicSuiteInputs !== undefined && typeof policy.publicSuiteInputs !== 'function') ||
        (pdf !== undefined && (!pdf || typeof pdf.attachmentName !== 'string' || !pdf.attachmentName.trim() ||
          typeof pdf.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(pdf.fingerprint) ||
          !Array.isArray(pdf.text) || !pdf.text.length || !pdf.text.every(value => typeof value === 'string' ||
            (value instanceof RegExp && !value.global && !value.sticky)))) ||
        (diagnostics !== undefined && (!(diagnostics instanceof Map) || [...diagnostics].some(([title, identity]) =>
          typeof title !== 'string' || !title.trim() || typeof identity?.file !== 'string' ||
          !/^(?:[\w-]+\/)*[\w.-]+\.(?:spec|test)\.[cm]?[jt]s$/.test(identity.file) ||
          typeof identity.id !== 'string' || !/^[A-Za-z0-9_-]{1,30}$/.test(identity.id)))) ||
        !(policy.approvedHosts instanceof Set) || !(policy.approvedEmails instanceof Set)) return null;
    return policy;
  } catch {
    return null;
  }
}

export const publicationPolicy = await loadPublicationPolicy();

