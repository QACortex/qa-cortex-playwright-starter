import { randomBytes, randomInt, randomUUID } from 'node:crypto';

const alphanumeric = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const maxStringLength = 1_000_000;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function uniqueId(prefix?: string): string {
  if (prefix !== undefined && (typeof prefix !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(prefix))) {
    throw new TypeError('ID prefix must start with a letter or digit and use only letters, digits, hyphens or underscores.');
  }
  const id = randomUUID();
  return prefix === undefined ? id : `${prefix}-${id}`;
}

export function uniqueEmail(prefix = 'test', domain = 'example.invalid'): string {
  // 31 prefix characters, one separator and 32 UUID characters fit the 64-character local part.
  if (typeof prefix !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,30}$/i.test(prefix)) {
    throw new TypeError('Email prefix must use 1–31 letters, digits, hyphens or underscores and start with a letter or digit.');
  }
  if (typeof domain !== 'string' || domain.length > 253) {
    throw new TypeError('Email domain must be a dotted ASCII hostname.');
  }
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every(label => domainLabel.test(label)) || !/[a-z]/i.test(labels.at(-1)!)) {
    throw new TypeError('Email domain must be a dotted ASCII hostname.');
  }
  if (prefix.length + 34 + domain.length > 254) {
    throw new RangeError('Generated email address would exceed 254 characters.');
  }
  return `${prefix}-${randomUUID().replaceAll('-', '')}@${domain.toLowerCase()}`;
}

export function randomString(length: number): string {
  if (!Number.isInteger(length) || length < 0 || length > maxStringLength) {
    throw new RangeError('String length must be an integer from 0 to 1,000,000.');
  }
  let result = '';
  // Discard the unused byte values to give every character the same probability.
  const limit = 256 - 256 % alphanumeric.length;
  while (result.length < length) {
    const bytes = randomBytes(Math.min(length - result.length, 4096));
    for (const byte of bytes) {
      if (byte < limit) result += alphanumeric[byte % alphanumeric.length];
    }
  }
  return result;
}

export function randomNumber(min: number, max: number): number {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
    throw new RangeError('Bounds must be safe integers with min less than or equal to max.');
  }
  if (min === max) return min;

  // BigInt keeps the span exact even when it exceeds Number.MAX_SAFE_INTEGER.
  const span = BigInt(max) - BigInt(min);
  const bits = span.toString(2).length;
  const mask = (1n << BigInt(bits)) - 1n;
  let offset: bigint;
  do {
    offset = BigInt('0x' + randomBytes(Math.ceil(bits / 8)).toString('hex')) & mask;
  } while (offset > span);
  return Number(BigInt(min) + offset);
}

export function randomBoolean(): boolean {
  return randomInt(2) === 1;
}

export function formatDate(date: Date): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError('Expected a valid Date.');
  }
  if (date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new RangeError('UTC year must be between 0000 and 9999.');
  }
  return date.toISOString().slice(0, 10);
}

export function timestamp(): string {
  return new Date().toISOString().replaceAll(':', '-');
}
