import { randomBytes } from 'node:crypto';
import { readShopCredentials } from './fixtures/shop/shop-credentials.cjs';

const runName = /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const demoEmail = 'demo@qacortex.com';
const demoPassword = 'Test@123';
const registrationEmail = 'registration-automation@example.invalid';
const registrationPassword = /QaSynthetic-[a-f0-9]{32}!/;
const demoPhone = '07700900123';
const orderId = /^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/;
const approvedLabEmails = ['lab-user@example.invalid', 'lab-feedback@example.invalid'];
const approvedFill = new Set([
  'Synthetic Lab User', 'Demo Address', 'Synthetic Lab Customer', 'Synthetic feedback for automation.',
  ...approvedLabEmails,
  'Sample', 'Shopper', demoPhone, '25 Test Street', 'Flat 4', 'London', 'SW1A 1AA',
  'Apple', 'QA10', 'Test User', '4242424242424242', '123',
]);
const approvedUrls = new Set(['qacortex.com', 'github.com', 'playwright.dev']);
export function publicRegistrationInputs(env) {
  if (env.ENV !== 'qa' || !['all', 'regression'].includes(env.SELECTED_SUITE)) return null;
  const { fields: { username, password } } = readShopCredentials(env);
  if (username.value !== demoEmail || password.value !== demoPassword) return null;
  return { email: registrationEmail, password: 'QaSynthetic-' + randomBytes(16).toString('hex') + '!' };
}

export function demoCredentialsApproved(env) {
  if (env.ENV !== undefined && env.ENV !== 'qa') return false;
  const { environment, fields: { username, password, registrationEmail: email, registrationPassword } } = readShopCredentials(env);
  if (environment !== 'qa') return false;
  if (env.SELECTED_SUITE === 'smoke' && !username.value && !password.value &&
      !email.value && !registrationPassword.value) return true;
  if (username.value !== demoEmail || password.value !== demoPassword) return false;
  const needsRegistration = ['all', 'regression'].includes(env.SELECTED_SUITE);
  return !needsRegistration && !email.value && !registrationPassword.value ||
    email.value === registrationEmail && /^QaSynthetic-[a-f0-9]{32}!$/.test(registrationPassword.value ?? '');
}

export function isPublicFillApproved(value) {
  return approvedFill.has(value) || orderId.test(value ?? '') || /^(?:0[1-9]|1[0-2])\/\d{2}$/.test(value ?? '');
}

const price = /^£(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/;
const invoiceText = [
    'QA Cortex Shop', 'Demo Invoice',
    /^Order ID: QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/,
    /^Order date: \d{1,2} [A-Za-z]{3} \d{4}, \d{2}:\d{2} \\\(UK time\\\)$/,
    'Order status: Confirmed', 'Shipping Address', /^(?:Demo Customer|Sample Shopper)$/, '25 Test Street', 'Flat 4',
    'London, SW1A 1AA', 'United Kingdom', 'Ordered Products', 'Product', 'Unit price', 'Qty', 'Subtotal',
    'Apple iPhone 15', price, '1', price, 'Dell Inspiron 15', price, '1', price,
    'Order Summary', 'Product subtotal', price, 'Coupon discount \\(QA10\\)', /^-£[\d,]+\.\d{2}$/,
    'Delivery charge', price, 'Grand total', price, 'Payment method: Credit / Debit Card',
    'Payment status: Simulated Paid',
    'This is a simulated invoice generated for automation testing purposes only. No actual payment has been',
    'processed.', 'Page 1 of 1',
  ];

function matchesKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

const amountKeys = ['subtotalPence', 'discountPence', 'deliveryChargePence', 'totalAmountPence'];
const money = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const shopTitles = new Map([
  ['TC-02', 'TC-02 – Existing User Shopping End-to-End'],
  ['TC-03', 'TC-03 – Newly Registered User Shopping End-to-End'],
]);
const labInvoiceTitle = 'TC-05 – Handling Multiple Windows';
const labInvoiceCustomer = 'Synthetic Invoice Customer';

function isLabInvoiceData(data, customer) {
  return matchesKeys(data, ['invoiceNumber', 'customer', 'amount', 'status']) &&
    data.invoiceNumber === 'INV-10042' && data.customer === customer && data.status === 'Paid' &&
    matchesKeys(data.amount, ['minorUnits', 'currency']) &&
    data.amount.minorUnits === 125000 && data.amount.currency === 'GBP';
}

export function publicRuntimeRecord(record) {
  // The public copy uses a synthetic name for the reviewed, app-owned Lab invoice.
  if (record.testId === 'TC-05' && isLabInvoiceData(record.data, 'Daniel Foster')) {
    record = { ...record, data: { ...record.data, customer: labInvoiceCustomer } };
  }
  return isPublicRuntimeExport(record) ? record : null;
}

const reviewedProducts = ['Apple iPhone 15', 'Dell Inspiron 15'];

export function isPublicRuntimeExport(record) {
  if (!matchesKeys(record, ['schemaVersion', 'runId', 'testId', 'testTitle', 'project', 'environment',
    'retry', 'repeatIndex', 'executedAt', 'status', 'data']) ||
    record.schemaVersion !== 1 || record.status !== 'passed' || record.environment !== 'qa' ||
    !runName.test(record.runId) || !['chromium', 'firefox', 'webkit'].includes(record.project) ||
    !Number.isSafeInteger(record.repeatIndex) || record.repeatIndex < 0 ||
    !Number.isSafeInteger(record.retry) || record.retry < 0 ||
    !Number.isFinite(Date.parse(record.executedAt))) return false;
  const d = record.data;
  if (record.testId === 'TC-05') return record.testTitle === labInvoiceTitle && isLabInvoiceData(d, labInvoiceCustomer);
  if (!shopTitles.has(record.testId) || shopTitles.get(record.testId) !== record.testTitle) return false;
  if (!matchesKeys(d, ['orderNumber', 'orderDate', 'currency', 'products', 'couponCode', ...amountKeys]) ||
    typeof d.orderNumber !== 'string' || !/^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(d.orderNumber) ||
    typeof d.orderDate !== 'string' || !/^\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}, \d{2}:\d{2} \(UK time\)$/.test(d.orderDate) ||
    d.currency !== 'GBP' || d.couponCode !== 'QA10' || !amountKeys.every(k => money(d[k])) ||
    !Array.isArray(d.products) || d.products.length !== reviewedProducts.length) return false;
  if (!d.products.every(p => matchesKeys(p, ['name', 'quantity', 'unitPricePence', 'subtotalPence']) &&
    reviewedProducts.includes(p.name) && Number.isSafeInteger(p.quantity) && p.quantity > 0 && p.quantity <= 99 &&
    money(p.unitPricePence) && money(p.subtotalPence) && p.quantity * p.unitPricePence === p.subtotalPence)) return false;
  return new Set(d.products.map(p => p.name)).size === reviewedProducts.length &&
    d.products.reduce((sum, p) => sum + p.subtotalPence, 0) === d.subtotalPence &&
    d.subtotalPence - d.discountPence + d.deliveryChargePence === d.totalAmountPence;
}

const tests = new Map([
  ['TC-01 – User Information Form', 'lab/user-information.spec.ts'],
  ['TC-04 – Handling Alert Popups', 'lab/javascript-alerts.spec.ts'],
  ['TC-05 – Handling Multiple Windows', 'lab/browser-windows.spec.ts'],
  ['TC-06 – Handling Iframes', 'lab/frames-iframes.spec.ts'],
  ['TC-07 – Handling Dynamic Web Tables', 'lab/dynamic-web-tables.spec.ts'],
  ['TC-08 – Handling Dynamic Element States', 'lab/dynamic-element-states.spec.ts'],
  ['TC-09 – Handling Dynamic Text', 'lab/dynamic-text-attributes.spec.ts'],
  ['TC-02 – Existing User Shopping End-to-End', 'shop/shopping-e2e.spec.ts'],
  ['TC-03 – Newly Registered User Shopping End-to-End', 'shop/shopping-e2e.spec.ts'],
]);

export default {
  publicRegistrationInputs,
  publicSuiteInputs: (suite, env) => {
    const inputs = publicRegistrationInputs({ ...env, SELECTED_SUITE: suite });
    return inputs && { QA_REGISTRATION_EMAIL: inputs.email, QA_REGISTRATION_PASSWORD: inputs.password };
  },
  demoCredentialsApproved,
  isPublicFillApproved,
  invoiceAttachmentName: 'Order Invoice',
  invoiceFingerprint: '52cb2349add450180c2d276c833273800b223a2265fa6adc15b527130254f8a9',
  invoiceText,
  publicRuntimeRecord,
  isPublicRuntimeExport,
  runtimeLabel: id => shopTitles.has(id) ? 'Order JSON' : id === 'TC-05' ? 'Invoice JSON' : 'Runtime JSON',
  privateInvoiceName: /^QA-Cortex-Invoice-[A-Z0-9-]+\.pdf$/,
  diagnostics: new Map([...tests].map(([title, file]) => [title, { file, id: title.slice(0, 5) }])),
  approvedHosts: approvedUrls,
  approvedEmails: new Set([demoEmail, registrationEmail, ...approvedLabEmails]),
  isApprovedPhone: phone => phone.trim().endsWith(demoPhone),
  hasDemoCredential: text => text.includes(demoPassword) || registrationPassword.test(text),
};
