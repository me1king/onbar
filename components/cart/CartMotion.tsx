'use client';

import { createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ShoppingCart } from 'lucide-react';
import { ElfIllustration } from '@/components/christmas/ChristmasAnimations';

type CartMotionDetail = {
  direction: 'to-cart' | 'to-catalog';
  id: number;
  name: string;
  image: string;
  cartKey?: string;
};

const CART_MOTION_EVENT = 'ob:cart-motion';

function isVisible(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  return style.display !== 'none'
    && style.visibility !== 'hidden'
    && rect.width > 0
    && rect.height > 0
    && rect.bottom > 0
    && rect.right > 0
    && rect.top < window.innerHeight
    && rect.left < window.innerWidth;
}

function findTarget(name: 'cart' | 'catalog') {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-cart-motion-target="${name}"]`))
    .find(isVisible) ?? null;
}

function findProductImage(productId: number) {
  const products = document.querySelectorAll<HTMLElement>('[data-cart-motion-product]');
  for (const product of products) {
    if (product.dataset.cartMotionProduct !== String(productId)) continue;
    const image = product.querySelector('img');
    if (image && isVisible(image)) return image;
  }
  return null;
}

function findCartImage(detail: CartMotionDetail) {
  const items = document.querySelectorAll<HTMLElement>('[data-cart-motion-cart]');
  for (const item of items) {
    const cartKey = item.dataset.cartMotionCart;
    if (cartKey !== (detail.cartKey || String(detail.id))) continue;
    const image = item.querySelector('img');
    if (image && isVisible(image)) return image;
  }
  return null;
}

function animateItem(detail: CartMotionDetail, fallbackSource: HTMLElement | null) {
  if (!detail.image || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const source = detail.direction === 'to-cart'
    ? findProductImage(detail.id) || fallbackSource
    : findCartImage(detail);
  const target = findTarget(detail.direction === 'to-cart' ? 'cart' : 'catalog');
  if (!source || !target) return;

  const sourceRect = source.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const width = 88;
  const height = 96;
  const startX = sourceRect.left + sourceRect.width / 2 - width / 2;
  const startY = sourceRect.top + sourceRect.height / 2 - height / 2;
  const deltaX = targetRect.left + targetRect.width / 2 - (startX + width / 2);
  const deltaY = targetRect.top + targetRect.height / 2 - (startY + height / 2);
  const carrier = document.createElement('div');

  carrier.setAttribute('aria-hidden', 'true');
  Object.assign(carrier.style, {
    position: 'fixed',
    zIndex: '9999',
    top: `${startY}px`,
    left: `${startX}px`,
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: 'none'
  });
  document.body.appendChild(carrier);
  const root = createRoot(carrier);
  root.render(createElement('div', {
    className: `cart-motion-carrier${detail.direction === 'to-catalog' ? ' is-reversed' : ''}`
  },
  createElement(ElfIllustration, { className: 'cart-motion-elf' }),
  createElement('img', { src: detail.image, alt: '', className: 'cart-motion-product' }),
  createElement('span', { className: 'cart-motion-basket' }, createElement(ShoppingCart))));

  const animation = carrier.animate([
    { transform: 'translate(0, 0) scale(1)', opacity: 1, offset: 0 },
    { transform: `translate(${deltaX / 2}px, ${deltaY / 2 - 56}px) scale(.9) rotate(-5deg)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${deltaX}px, ${deltaY}px) scale(.15) rotate(5deg)`, opacity: 0.15, offset: 1 }
  ], {
    duration: 1050,
    easing: 'cubic-bezier(.2,.8,.25,1)',
    fill: 'forwards'
  });

  const removeCarrier = () => {
    root.unmount();
    carrier.remove();
  };
  animation.onfinish = removeCarrier;
  animation.oncancel = removeCarrier;
}

export default function CartMotion() {
  useEffect(() => {
    let lastInteraction: { element: HTMLElement; at: number } | null = null;
    const rememberInteraction = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const product = event.target.closest<HTMLElement>('[data-cart-motion-product]');
      const image = product?.querySelector<HTMLElement>('img');
      const action = event.target.closest<HTMLElement>('button, a');
      const element = image && isVisible(image) ? image : action;
      if (element && isVisible(element)) lastInteraction = { element, at: Date.now() };
    };

    const handleCartMotion = (event: Event) => {
      const detail = (event as CustomEvent<CartMotionDetail>).detail;
      if (!detail || !Number.isSafeInteger(detail.id) || !detail.name) return;
      const fallbackSource = lastInteraction && Date.now() - lastInteraction.at < 4000
        ? lastInteraction.element
        : null;
      animateItem(detail, fallbackSource);
    };

    document.addEventListener('pointerdown', rememberInteraction, true);
    document.addEventListener('click', rememberInteraction, true);
    window.addEventListener(CART_MOTION_EVENT, handleCartMotion);
    return () => {
      document.removeEventListener('pointerdown', rememberInteraction, true);
      document.removeEventListener('click', rememberInteraction, true);
      window.removeEventListener(CART_MOTION_EVENT, handleCartMotion);
    };
  }, []);

  return null;
}
