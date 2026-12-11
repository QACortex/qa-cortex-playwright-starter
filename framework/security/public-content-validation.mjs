import { publicationPolicy } from './publication-policy.mjs';
import project from '../configuration/project.cjs';

const profileUrls = profile => [profile.baseURL, ...Object.values(profile.targets ?? {})].map(value => new URL(value));
const publicationEnvironment = project.settings.publication?.environment;
const approvedUrls = publicationPolicy ? profileUrls(project.settings.environments[publicationEnvironment]) : [];
const privateUrls = publicationPolicy ? Object.entries(project.settings.environments)
  .filter(([id]) => id !== publicationEnvironment)
  .flatMap(([, profile]) => profileUrls(profile))
  .filter(url => !approvedUrls.some(approved => approved.href === url.href)) : [];
const urlPath = url => url.pathname.replace(/%[\da-f]{2}/gi, encoded =>
  String.fromCharCode(Number.parseInt(encoded.slice(1), 16))).replace(/\/$/, '');

function privateEnvironmentUrl(url) {
  const path = urlPath(url);
  if (approvedUrls.some(approved => approved.origin === url.origin && urlPath(approved) === path)) return false;
  return privateUrls.some(target => {
    if (target.origin !== url.origin) return false;
    const prefix = urlPath(target);
    return path === prefix || path.startsWith(prefix + '/');
  });
}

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
  for (const source of value.match(/https?:\/\/[^\s"'<>\\]+/gi) ?? []) {
    const url = URL.parse(source.replace(/[),.;\]]+$/, ''));
    check(url && publicationPolicy?.approvedHosts.has(url.hostname), 'A non-approved URL host was detected.');
    check(!privateEnvironmentUrl(url), 'A private environment URL was detected.');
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
