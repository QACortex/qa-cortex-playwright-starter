const shopOrigin = 'https://qacortex.com';

export function assertApprovedShopUrl(currentUrl: string, ...approvedPaths: string[]): void {
  const url = URL.parse(currentUrl);
  if (!url || url.origin !== shopOrigin || url.username || url.password ||
      url.search || url.hash || !approvedPaths.includes(url.pathname)) {
    throw new Error('Credential or payment entry blocked: expected the approved QA Cortex Shop URL.');
  }
}
