import { publicationPolicy } from './publication-policy.mjs';

export class ReportBlocked extends Error {}

export function check(condition, reason) {
  if (!condition) throw new ReportBlocked(reason);
}

export function scanCredentialValues(value) {
  check(!publicationPolicy?.hasDemoCredential(value), 'A demo credential value was recorded.');
}

export function scanText(value) {
  scanCredentialValues(value);
  // Check serialized values before writing; never include matched strings in diagnostics.
  check(!/(?:-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|xox[baprs]-|sk-(?:proj-)?)[\w-]{18,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:^|[^\w])(?:[A-Z]:[\\/]|\/(?:home|Users|mnt|private|opt\/hostedtoolcache)\/)|file:\/\/|\\\\[^\\\s]+\\[^\\\s]+)/i.test(value),
    'Credential-shaped data or a machine-specific path was detected.');
  check(!/data:[^,\s]{0,120};base64,|(?:^|[^\w+/])[A-Za-z0-9+/]{512,}={0,2}(?:$|[^\w+/])/i.test(value),
    'Unexpected encoded content in report data.');
  for (const email of value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
    check(publicationPolicy?.approvedEmails.has(email.toLowerCase()), 'An email address outside the approved demo account was detected.');
  }
  check(!/(?:[?&](?:token|session|secret|password|api[_-]?key|auth|signature)=|https?:\/\/[^/\s]+@)/i.test(value),
    'A credential-bearing URL was detected.');
  for (const url of value.match(/https?:\/\/[A-Za-z0-9.-]+/g) ?? []) {
    check(publicationPolicy?.approvedHosts.has(new URL(url).hostname), 'A non-approved URL host was detected.');
  }
  for (const phone of value.match(/(?:^|[^\d])(?:\+44\d{10}|07\d{9})(?!\d)/g) ?? []) {
    check(publicationPolicy?.isApprovedPhone(phone), 'A phone number outside the approved demo fixture was detected.');
  }
}

export function scanJson(value, onObject = () => {}) {
  if (typeof value === 'string') {
    scanText(value);
  } else if (value && typeof value === 'object') {
    if (!Array.isArray(value)) onObject(value);
    for (const [key, child] of Object.entries(value)) {
      check(!/^(?:password|secret|token|api[_-]?key|authorization|cookie|set-cookie|session[_-]?id)$/i.test(key),
        'An authentication or session data field was detected.');
      scanJson(child, onObject);
    }
  }
}
