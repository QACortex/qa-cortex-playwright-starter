export type ShopAccount = 'existing' | 'registration';
export type ShopCredentials = { email: string; password: string };

export function validateShopSuiteCredentials(suite?: string, env?: NodeJS.ProcessEnv): void;
export function requireShopCredentials(account: ShopAccount, env?: NodeJS.ProcessEnv): ShopCredentials;
