export function calculateCheckoutTotal(
  subtotal: number,
  deliveryFee: number,
  couponDiscount: number,
  pointsDiscount: number
) {
  return Math.max(0, subtotal + deliveryFee - couponDiscount - pointsDiscount);
}
