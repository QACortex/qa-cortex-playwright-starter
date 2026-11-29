import { stat } from 'node:fs/promises';
import { win32 } from 'node:path';
import { expect, test } from '@playwright/test';
import { HeaderComponent } from '../../components/shop/header.component';
import { AuthPage } from '../../pages/shop/auth.page';
import { CheckoutPage } from '../../pages/shop/checkout.page';
import { OrderConfirmationPage } from '../../pages/shop/order-confirmation.page';
import { OrderHistoryPage } from '../../pages/shop/order-history.page';
import { ProductCataloguePage } from '../../pages/shop/product-catalogue.page';
import { ShoppingCartPage } from '../../pages/shop/shopping-cart.page';
import shoppingData from '../../test-data/shop/shopping.json';

test.describe('End-to-End Shopping', () => {
  test('Verify complete end-to-end shopping journey with coupon discount and order confirmation', async ({ page }, testInfo) => {
    // Test data
    const { QA_USERNAME: email, QA_PASSWORD: password } = process.env;
    const { customer, products, coupon, shippingAddress, delivery, payment, orderConfirmation } = shoppingData;
    const { firstProduct, secondProduct } = products;
    const standardDeliveryPence = Math.round(delivery.standard.charge * 100);
    const expressDeliveryPence = Math.round(delivery.express.charge * 100);

    if (!email || !password) {
      throw new Error('Set QA_USERNAME and QA_PASSWORD before running the end-to-end shopping test.');
    }

    // Generate a future expiry month without changing the imported demo data.
    const expiry = new Date();
    const expiryMonth = String(expiry.getMonth() + 1).padStart(2, '0');
    const expiryYear = String(expiry.getFullYear() + payment.expiryYearsFromNow).slice(-2);
    const expiryDate = expiryMonth + '/' + expiryYear;

    // Page objects
    const authPage = new AuthPage(page);
    const productCataloguePage = new ProductCataloguePage(page);
    const shoppingCartPage = new ShoppingCartPage(page);
    const checkoutPage = new CheckoutPage(page);
    const orderConfirmationPage = new OrderConfirmationPage(page);
    const orderHistoryPage = new OrderHistoryPage(page);

    // Components
    const header = new HeaderComponent(page);

    // Stage 1 - Authentication
    await test.step('Authentication', async () => {
      // Sign in and confirm the fresh browser context starts with an empty cart
      await authPage.open();
      await authPage.verifySignInTabIsSelected();
      await authPage.enterEmail(email);
      await authPage.enterPassword(password);
      await authPage.setRememberMe(true);
      await authPage.verifyRememberMeIsChecked();
      await authPage.clickSignIn();
      await productCataloguePage.verifyPageLoaded();
      await header.verifyCartCount(0);
    });

    // Stage 2 - Product Catalogue
    const { dellUnitPence, appleUnitPence } = await test.step('Product Catalogue', async () => {
      // Find Dell Inspiron 15 using filters and capture its current modal price
      await productCataloguePage.setCategory(firstProduct.category, true);
      await productCataloguePage.setBrand(firstProduct.brand, true);
      await productCataloguePage.selectSortBy(firstProduct.sortBy);
      await productCataloguePage.verifyProductIsDisplayed(firstProduct.name);
      await productCataloguePage.openProductDetails(firstProduct.name);
      await productCataloguePage.verifyProductDetailsName(firstProduct.name);
      const dellUnitPence = Math.round((await productCataloguePage.getProductDetailsPrice()) * 100);
      expect(Number.isFinite(dellUnitPence)).toBe(true);
      expect(dellUnitPence).toBeGreaterThan(0);

      await productCataloguePage.addProductToCartFromDetails();
      await productCataloguePage.closeProductDetails();
      await header.verifyCartCount(1);
      await productCataloguePage.clearFilters();

      // Find Apple iPhone 15 using autocomplete and capture its current card price
      await productCataloguePage.enterSearchText(secondProduct.searchText);
      await productCataloguePage.verifySearchSuggestionIsDisplayed(secondProduct.name);
      await productCataloguePage.selectSearchSuggestion(secondProduct.name);
      await productCataloguePage.verifyProductIsDisplayed(secondProduct.name);
      const appleUnitPence = Math.round((await productCataloguePage.getProductPrice(secondProduct.name)) * 100);
      expect(Number.isFinite(appleUnitPence)).toBe(true);
      expect(appleUnitPence).toBeGreaterThan(0);

      await productCataloguePage.addProductToCart(secondProduct.name);
      await header.verifyCartCount(2);
      return { dellUnitPence, appleUnitPence };
    });

    // Stage 3 - Shopping Cart
    const { dellSubtotalPence, appleSubtotalPence, orderSubtotalPence, totalItems, discountPence, standardGrandTotalPence } = await test.step('Shopping Cart', async () => {
      await header.clickCart();
      await shoppingCartPage.verifyPageLoaded();

      // Calculate expected amounts from catalogue prices using integer pence
      const dellSubtotalPence = dellUnitPence * firstProduct.quantity;
      const appleSubtotalPence = appleUnitPence * secondProduct.quantity;
      const orderSubtotalPence = dellSubtotalPence + appleSubtotalPence;
      const totalItems = firstProduct.quantity + secondProduct.quantity;

      // Verify each cart row and the order summary before applying the coupon
      await shoppingCartPage.verifyProductIsDisplayed(firstProduct.name);
      await shoppingCartPage.verifyProductIsDisplayed(secondProduct.name);
      await shoppingCartPage.verifyProductUnitPrice(firstProduct.name, dellUnitPence);
      await shoppingCartPage.verifyProductUnitPrice(secondProduct.name, appleUnitPence);
      await shoppingCartPage.verifyProductQuantity(firstProduct.name, firstProduct.quantity);
      await shoppingCartPage.verifyProductQuantity(secondProduct.name, secondProduct.quantity);
      await shoppingCartPage.verifyProductSubtotal(firstProduct.name, dellSubtotalPence);
      await shoppingCartPage.verifyProductSubtotal(secondProduct.name, appleSubtotalPence);
      await shoppingCartPage.verifyTotalItems(totalItems);
      await shoppingCartPage.verifyOrderSubtotal(orderSubtotalPence);
      await shoppingCartPage.verifyDiscount(0);
      await shoppingCartPage.verifyDeliveryCharge(standardDeliveryPence);
      await shoppingCartPage.verifyGrandTotal(orderSubtotalPence + standardDeliveryPence);

      // Apply the coupon and verify the recalculated summary
      await shoppingCartPage.enterCouponCode(coupon.code);
      await shoppingCartPage.clickApplyCoupon();
      await shoppingCartPage.verifyCouponApplied(coupon.code);
      const discountPence = Math.round(orderSubtotalPence * coupon.discountRate);
      await shoppingCartPage.verifyDiscount(discountPence);
      await shoppingCartPage.verifyOrderSubtotal(orderSubtotalPence);
      await shoppingCartPage.verifyDeliveryCharge(standardDeliveryPence);
      const standardGrandTotalPence = orderSubtotalPence + standardDeliveryPence - discountPence;
      await shoppingCartPage.verifyGrandTotal(standardGrandTotalPence);
      return { dellSubtotalPence, appleSubtotalPence, orderSubtotalPence, totalItems, discountPence, standardGrandTotalPence };
    });

    // Stage 4 - Checkout
    await test.step('Checkout', async () => {
      await shoppingCartPage.clickProceedToCheckout();
      await checkoutPage.verifyPageLoaded();

      // Verify the cart data carried through to the Checkout order summary
      await checkoutPage.verifyProductIsDisplayed(firstProduct.name);
      await checkoutPage.verifyProductIsDisplayed(secondProduct.name);
      await checkoutPage.verifyProductQuantity(firstProduct.name, firstProduct.quantity);
      await checkoutPage.verifyProductQuantity(secondProduct.name, secondProduct.quantity);
      await checkoutPage.verifyProductPrice(firstProduct.name, dellSubtotalPence);
      await checkoutPage.verifyProductPrice(secondProduct.name, appleSubtotalPence);
      await checkoutPage.verifyTotalItems(totalItems);
      await checkoutPage.verifyOrderSubtotal(orderSubtotalPence);
      await checkoutPage.verifyCouponApplied(coupon.code);
      await checkoutPage.verifyDiscount(discountPence);
      await checkoutPage.verifyDeliveryCharge(standardDeliveryPence);
      await checkoutPage.verifyGrandTotal(standardGrandTotalPence);

      // Verify pre-populated customer information and fill the remaining shipping fields
      await checkoutPage.verifyCustomerDetails(customer.firstName, customer.lastName, email);
      await checkoutPage.enterPhoneNumber(shippingAddress.phoneNumber);
      await checkoutPage.enterAddressLine1(shippingAddress.addressLine1);
      await checkoutPage.enterAddressLine2(shippingAddress.addressLine2);
      await checkoutPage.enterCity(shippingAddress.city);
      await checkoutPage.enterPostcode(shippingAddress.postcode);
      await checkoutPage.selectCountry(shippingAddress.country);

      // Verify the default, check the Express surcharge, then restore Standard Delivery
      await checkoutPage.verifyDeliveryMethodIsSelected(delivery.standard.method);
      await checkoutPage.selectDeliveryMethod(delivery.express.method);
      await checkoutPage.verifyDeliveryMethodIsSelected(delivery.express.method);
      await checkoutPage.verifyDeliveryCharge(expressDeliveryPence);
      await checkoutPage.verifyGrandTotal(orderSubtotalPence - discountPence + expressDeliveryPence);
      await checkoutPage.selectDeliveryMethod(delivery.standard.method);
      await checkoutPage.verifyDeliveryMethodIsSelected(delivery.standard.method);
      await checkoutPage.verifyDeliveryCharge(standardDeliveryPence);
      await checkoutPage.verifyGrandTotal(standardGrandTotalPence);

      // Confirm the simulated payment target before entering the demo card
      await expect(page).toHaveURL('https://qacortex.com/shop/checkout.html');
      await checkoutPage.verifyDemoPayment();
      await checkoutPage.selectPaymentMethod(payment.method);
      await checkoutPage.verifyPaymentMethodIsSelected(payment.method);
      await checkoutPage.enterCardholderName(payment.cardholderName);
      await checkoutPage.enterCardNumber(payment.cardNumber);
      await checkoutPage.enterExpiryDate(expiryDate);
      await checkoutPage.enterCvv(payment.cvv);

      // Accept the terms and verify the final amount before placing the demo order
      await checkoutPage.setTermsAndConditions(true);
      await checkoutPage.verifyTermsAndConditionsIsChecked();
      await checkoutPage.verifyGrandTotal(standardGrandTotalPence);
      await checkoutPage.clickPlaceOrder();
    });

    // Build the expected order once for confirmation and the Order Details modal.
    const expectedOrder = {
      orderStatus: orderConfirmation.orderStatus,
      shippingAddress: [
        `${customer.firstName} ${customer.lastName}`,
        shippingAddress.addressLine1,
        shippingAddress.addressLine2,
        `${shippingAddress.city}, ${shippingAddress.postcode}`,
        shippingAddress.country,
        email,
        shippingAddress.phoneNumber,
      ],
      deliveryMethod: delivery.standard.method,
      paymentMethod: payment.method,
      paymentStatus: orderConfirmation.paymentStatus,
      summary: {
        totalItems,
        subtotalPence: orderSubtotalPence,
        couponCode: coupon.code,
        discountPence,
        deliveryPence: standardDeliveryPence,
        totalPaidPence: standardGrandTotalPence,
      },
      products: [
        { name: firstProduct.name, unitPence: dellUnitPence, quantity: firstProduct.quantity, subtotalPence: dellSubtotalPence },
        { name: secondProduct.name, unitPence: appleUnitPence, quantity: secondProduct.quantity, subtotalPence: appleSubtotalPence },
      ],
    };

    // Stage 5 - Order Confirmation
    const { orderId, orderDate } = await test.step('Order Confirmation', async () => {
      await orderConfirmationPage.verifyPageLoaded();

      // Capture the ID and the date as displayed for comparison with My Orders.
      const orderId = await orderConfirmationPage.orderDetails.getOrderId();
      expect(orderId).toMatch(/^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/);
      const orderDate = await orderConfirmationPage.orderDetails.getOrderDate();
      await orderConfirmationPage.verifyOrderIdInUrl(orderId);
      await header.verifyCartCount(0);
      await orderConfirmationPage.orderDetails.verifyDetails({ ...expectedOrder, orderId, orderDate });
      return { orderId, orderDate };
    });

    // Stage 6 - Invoice Download
    await test.step('Invoice Download', async () => {
      const invoice = await orderConfirmationPage.downloadInvoice();
      expect(await invoice.failure()).toBeNull();
      const invoiceFileName = invoice.suggestedFilename();
      expect(invoiceFileName).toBe(`QA-Cortex-Invoice-${orderId}.pdf`);
      expect(invoiceFileName).toBe(win32.basename(invoiceFileName));

      // Each Playwright attempt owns a separate output directory.
      const invoicePath = testInfo.outputPath(invoiceFileName);
      await invoice.saveAs(invoicePath);
      const invoiceFile = await stat(invoicePath);
      expect(invoiceFile.isFile()).toBe(true);
      expect(invoiceFile.size).toBeGreaterThan(0);
      await testInfo.attach('Order Invoice', { path: invoicePath, contentType: 'application/pdf' });
    });

    // Stage 7 - Order History
    await test.step('Order History', async () => {
      await orderConfirmationPage.clickViewMyOrders();
      await orderHistoryPage.verifyPageLoaded();

      // Search using the ID captured from the confirmation page.
      await orderHistoryPage.searchOrder(orderId);
      await orderHistoryPage.verifySearchResultCount(1);
      await orderHistoryPage.verifyOrder(orderId, orderConfirmation.orderStatus, standardGrandTotalPence, totalItems);
      await orderHistoryPage.verifyOrderDate(orderId, orderDate);
      await orderHistoryPage.verifyOrderPaymentMethod(orderId, payment.method);
      await header.verifyCartCount(1);
    });

    // Stage 8 - Order Details Modal
    await test.step('Order Details Modal', async () => {
      await orderHistoryPage.clickViewDetails(orderId);
      await orderHistoryPage.verifyOrderDetailsModalIsVisible();

      // Compare the modal's details, address, summary and products with the same expected order.
      await orderHistoryPage.orderDetails.verifyDetails({ ...expectedOrder, orderId, orderDate });

      await orderHistoryPage.closeOrderDetailsModal();
      await orderHistoryPage.verifyOrderDetailsModalIsClosed();
      await orderHistoryPage.verifyPageLoaded();
    });

    // Stage 9 - Logout
    await test.step('Logout', async () => {
      await header.clickLogout();

      // Verify the logout redirect and the returned sign-in form.
      await authPage.verifyPageLoaded();
      await authPage.verifySignInTabIsSelected();
    });
  });
});
