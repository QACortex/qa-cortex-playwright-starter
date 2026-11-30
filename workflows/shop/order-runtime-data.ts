export type OrderRuntimeData = {
  orderNumber: string;
  orderDate: string;
  currency: 'GBP';
  products: {
    name: string;
    quantity: number;
    unitPricePence: number;
    subtotalPence: number;
  }[];
  subtotalPence: number;
  couponCode: string;
  discountPence: number;
  deliveryChargePence: number;
  totalAmountPence: number;
};
