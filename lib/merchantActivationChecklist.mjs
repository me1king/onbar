export function buildMerchantActivationChecklist({
  products,
  productError,
  sellableProductNames = [],
  availabilityError,
  order,
  orderError,
  shopUrl
}) {
  const steps = [{
    id: 'approval',
    title: 'Merchant approval',
    state: 'complete',
    detail: 'Your Merchant Studio access confirms this shop is approved.',
    actionLabel: null,
    actionHref: null
  }];

  if (productError) {
    steps.push({
      id: 'product',
      title: 'Publish your first product',
      state: 'unavailable',
      detail: productError,
      actionLabel: 'Open product listings',
      actionHref: '/merchant/dashboard#merchant-listing-form'
    });
  } else {
    const publishedProduct = (products || []).find(product => product.status === 'published');
    const latestProduct = (products || [])[0];
    if (publishedProduct) {
      steps.push({
        id: 'product',
        title: 'Publish your first product',
        state: 'complete',
        detail: `${publishedProduct.name} is published in your shop.`,
        actionLabel: 'View product listings',
        actionHref: '/merchant/dashboard'
      });
    } else if (latestProduct) {
      const reviewNote = latestProduct.review_note ? ` Review note: ${latestProduct.review_note}` : '';
      steps.push({
        id: 'product',
        title: 'Publish your first product',
        state: 'in_progress',
        detail: `${latestProduct.name} is ${latestProduct.status.replaceAll('_', ' ')}.${reviewNote}`,
        actionLabel: 'Review product listings',
        actionHref: '/merchant/dashboard'
      });
    } else {
      steps.push({
        id: 'product',
        title: 'Publish your first product',
        state: 'pending',
        detail: 'Add a product listing and submit it for Market review.',
        actionLabel: 'Add your first product',
        actionHref: '/merchant/dashboard#merchant-listing-form'
      });
    }
  }

  if (availabilityError || productError) {
    steps.push({
      id: 'stock',
      title: 'Set a live price and stock',
      state: 'unavailable',
      detail: availabilityError || productError,
      actionLabel: 'Review product listings',
      actionHref: '/merchant/dashboard'
    });
  } else if (sellableProductNames.length) {
    steps.push({
      id: 'stock',
      title: 'Set a live price and stock',
      state: 'complete',
      detail: `${sellableProductNames[0]} has an active price and stock available for sale.`,
      actionLabel: 'Manage product listings',
      actionHref: '/merchant/dashboard'
    });
  } else {
    steps.push({
      id: 'stock',
      title: 'Set a live price and stock',
      state: 'pending',
      detail: 'A published product needs an active price and available stock before customers can place an order.',
      actionLabel: products?.some(product => product.status === 'published') ? 'Add price and stock' : 'Publish a product first',
      actionHref: '/merchant/dashboard#merchant-listing-form'
    });
  }

  if (orderError) {
    steps.push({
      id: 'order',
      title: 'Receive your first order',
      state: 'unavailable',
      detail: orderError,
      actionLabel: 'View your shop',
      actionHref: '/merchant/dashboard'
    });
  } else if (order) {
    steps.push({
      id: 'order',
      title: 'Receive your first order',
      state: 'complete',
      detail: `Your first recorded order is ${order.reference || order.id} (${order.status || 'status not provided'}). Payment status: ${order.payment_status || 'not provided'}.`,
      actionLabel: 'Manage your shop',
      actionHref: '/merchant/dashboard'
    });
  } else {
    steps.push({
      id: 'order',
      title: 'Receive your first order',
      state: 'pending',
      detail: 'No non-cancelled order is recorded for this shop yet. Keep a product published and share your shop with customers.',
      actionLabel: shopUrl ? 'Share your live shop' : 'Open Merchant Studio',
      actionHref: shopUrl || '/merchant/dashboard'
    });
  }

  steps.push({
    id: 'payout',
    title: 'Confirm your first payout',
    state: 'unavailable',
    detail: 'Merchant Studio has no verified merchant payout ledger to check. A per-unit payout price or delivered-order statement is not proof that money was paid. Contact Market Operations to confirm settlement.',
    actionLabel: 'Review order statement',
    actionHref: '/merchant/network'
  });

  return steps;
}
