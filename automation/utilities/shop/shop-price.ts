const shopPrice = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

export function formatShopPrice(pence: number): string {
  return shopPrice.format(pence / 100);
}
