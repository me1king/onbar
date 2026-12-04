"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { OB_OS } from "@/lib/onlineBarOS";
import { supabase } from "@/lib/supabaseClient";
import { Product } from "@/types/product";

export interface EngravingCustomization {
  text: string;
  font: 'classic' | 'modern' | 'signature';
  finish: 'matte_black' | 'brushed_steel';
  giftPackage: boolean;
  giftMessage: string | null;
  spellingApproved: true;
}

export interface CartItem {
  id: number;
  name: string;
  price: number;
  base_price: number;
  image: string;
  quantity: number;
  category?: string;
  size?: string;
  wholesale_price?: number;
  wholesale_min_qty?: number;
  addons?: Array<{ id: string; name: string; price: number }>;
  engraving?: EngravingCustomization;
  engraving_fee?: number;
  gift_packaging_fee?: number;
  cart_key?: string;
  stock?: number;
  variant_stock?: Record<string, number>;
  is_bite?: boolean;
  is_snack?: boolean;
  is_available_now?: boolean;
}

interface CartContextProps {
  cart: CartItem[];
  compareList: Product[];
  addToCart: (item: CartItem) => Promise<AddToCartResult>;
  addBundleToCart: (items: CartItem[]) => void;
  replaceCart: (items: unknown) => boolean;
  toggleCompare: (item: Product) => void;
  removeFromCart: (id: number, cartKey?: string) => void;
  clearCart: () => void;
  updateQuantity: (id: number, quantity: number, cartKey?: string) => void;
}

export interface AddToCartResult {
  ok: boolean;
  error?: string;
}

function getCartKey(item: CartItem) {
  const addonIds = (item.addons || []).map(addon => addon.id).sort().join(',');
  const engraving = item.engraving ? JSON.stringify(item.engraving) : '';
  return `${item.id}:${item.size || 'Standard'}:${addonIds}:${engraving}`;
}

function getUnitPrice(item: CartItem, quantity: number) {
  const basePrice = item.wholesale_price && item.wholesale_min_qty && quantity >= item.wholesale_min_qty
    ? item.wholesale_price
    : item.base_price ?? item.price;
  const addonPrice = (item.addons || []).reduce((sum, addon) => sum + addon.price, 0);
  const customizationPrice = Number(item.engraving_fee || 0) + Number(item.gift_packaging_fee || 0);
  return basePrice + addonPrice + customizationPrice;
}

function isEngravingCustomization(value: unknown): value is EngravingCustomization {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const engraving = value as Record<string, unknown>;
  return typeof engraving.text === 'string'
    && ['classic', 'modern', 'signature'].includes(String(engraving.font))
    && ['matte_black', 'brushed_steel'].includes(String(engraving.finish))
    && typeof engraving.giftPackage === 'boolean'
    && (engraving.giftMessage === null || typeof engraving.giftMessage === 'string')
    && engraving.spellingApproved === true;
}

function normalizeRecoveredCart(items: unknown): CartItem[] | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  const recoveredItems: CartItem[] = [];
  for (const value of items) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    const id = Number(item.id);
    const quantity = Number(item.quantity);
    const price = Number(item.price);
    const basePrice = Number(item.base_price ?? item.price);
    const addons = Array.isArray(item.addons)
      ? item.addons.map(addon => {
        if (!addon || typeof addon !== 'object' || Array.isArray(addon)) return null;
        const value = addon as Record<string, unknown>;
        const addonPrice = Number(value.price);
        return typeof value.id === 'string' && typeof value.name === 'string' && Number.isFinite(addonPrice) && addonPrice >= 0
          ? { id: value.id, name: value.name, price: addonPrice }
          : null;
      })
      : undefined;
    const engraving = item.engraving;
    const hasValidEngraving = engraving == null || isEngravingCustomization(engraving);
    if (!Number.isSafeInteger(id) || id < 1
      || typeof item.name !== 'string' || !item.name.trim()
      || !Number.isFinite(price) || price < 0
      || !Number.isFinite(basePrice) || basePrice < 0
      || !Number.isSafeInteger(quantity) || quantity < 1
      || typeof item.image !== 'string'
      || (item.addons !== undefined && !Array.isArray(item.addons))
      || (Array.isArray(item.addons) && addons?.some(addon => addon === null))
      || !hasValidEngraving) {
      return null;
    }

    recoveredItems.push({
      id,
      name: item.name,
      price,
      base_price: basePrice,
      image: item.image,
      quantity,
      ...(typeof item.category === 'string' ? { category: item.category } : {}),
      ...(typeof item.size === 'string' ? { size: item.size } : {}),
      ...(addons ? {
        addons: addons.filter((addon): addon is { id: string; name: string; price: number } => addon !== null)
      } : {}),
      ...(isEngravingCustomization(engraving) ? { engraving } : {}),
      ...(Number.isFinite(Number(item.engraving_fee)) ? { engraving_fee: Number(item.engraving_fee) } : {}),
      ...(Number.isFinite(Number(item.gift_packaging_fee)) ? { gift_packaging_fee: Number(item.gift_packaging_fee) } : {}),
      ...(Number.isFinite(Number(item.wholesale_price)) ? { wholesale_price: Number(item.wholesale_price) } : {}),
      ...(Number.isSafeInteger(Number(item.wholesale_min_qty)) && Number(item.wholesale_min_qty) > 0
        ? { wholesale_min_qty: Number(item.wholesale_min_qty) }
        : {})
    });
  }
  return recoveredItems;
}

const CartContext = createContext<CartContextProps | undefined>(undefined);

function announceChristmasCartAdd(name: string, count: number, image?: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ob:christmas-basket', { detail: { name, count, image } }));
    window.dispatchEvent(new CustomEvent('ob:christmas-basket-count', { detail: { count } }));
  }
}

function announceCartMotion(direction: 'to-cart' | 'to-catalog', item: CartItem, cartKey?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ob:cart-motion', {
    detail: {
      direction,
      id: item.id,
      name: item.name,
      image: item.image,
      ...(cartKey ? { cartKey } : {})
    }
  }));
}

export const CartProvider = ({ children }: { children: React.ReactNode }) => {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [compareList, setCompareList] = useState<Product[]>([]);

  useEffect(() => {
    const savedCart = localStorage.getItem("cart");
    if (savedCart) {
      try {
        setCart(JSON.parse(savedCart));
      } catch (e) {
        console.warn("[OB_OS] Cart parse failed. Resetting node...", e);
        localStorage.removeItem("cart");
        setCart([]);
      }
    }
    setCartHydrated(true);
  }, []);

  useEffect(() => {
    if (!cartHydrated) return;
    localStorage.setItem("cart", JSON.stringify(cart));
    window.dispatchEvent(new CustomEvent('ob:christmas-basket-count', {
      detail: { count: cart.reduce((total, item) => total + Math.max(0, item.quantity), 0) }
    }));
  }, [cart, cartHydrated]);

  const addToCart = async (item: CartItem): Promise<AddToCartResult> => {
    const hasAvailabilitySnapshot = item.stock !== undefined || item.variant_stock !== undefined;
    if (!supabase && !hasAvailabilitySnapshot) {
      return { ok: false, error: 'Product availability could not be checked. Please refresh and try again.' };
    }
    const stock = Number(
      item.variant_stock?.[item.size || 'Standard']
      ?? item.stock
      ?? 0
    );
    const requestedQuantity = Math.max(1, Number(item.quantity || 1));
    const existingQuantity = cart
      .filter(cartItem => getCartKey(cartItem) === getCartKey(item))
      .reduce((total, cartItem) => total + cartItem.quantity, 0);

    if (hasAvailabilitySnapshot && (!Number.isFinite(stock) || stock < existingQuantity + requestedQuantity)) {
      return {
        ok: false,
        error: stock > 0
          ? `Only ${stock} ${item.name} ${item.size ? `(${item.size}) ` : ''}available.`
          : `${item.name} is currently unavailable.`
      };
    }

    if (hasAvailabilitySnapshot && (item.is_bite || item.is_snack) && item.is_available_now === false) {
      return { ok: false, error: `${item.name} is not available right now.` };
    }

    setCart((prevCart) => {
      const cartKey = getCartKey(item);
      const existingItem = prevCart.find((cartItem) => getCartKey(cartItem) === cartKey);

      if (existingItem) {
        return prevCart.map((cartItem) => {
          if (getCartKey(cartItem) === cartKey) {
              const newQty = cartItem.quantity + (item.quantity || 1);
              return { ...cartItem, cart_key: cartKey, quantity: newQty, price: getUnitPrice(cartItem, newQty) };
          }
          return cartItem;
        });
      }

      const qty = item.quantity || 1;
      return [...prevCart, {
        ...item,
        cart_key: cartKey,
        base_price: item.base_price ?? item.price,
        price: getUnitPrice(item, qty),
        quantity: qty
      }];
    });
    const basketCount = cart.reduce((total, cartItem) => total + Math.max(0, cartItem.quantity), 0)
      + requestedQuantity;
    announceChristmasCartAdd(item.name, basketCount, item.image);
    announceCartMotion('to-cart', item);

    // Analytics and the authoritative stock check stay off the click-to-cart path.
    const win = window as unknown as Window & { fbq?: (...args: unknown[]) => void };
    if (typeof window !== 'undefined' && win.fbq) {
      win.fbq('track', 'AddToCart', {
        content_name: item.name,
        content_ids: [item.id],
        content_type: 'product',
        value: item.price,
        currency: 'KES'
      });
    }
    if (supabase) {
      void supabase
        .from('products')
        .select('name, stock, variant_stock, is_bite, is_snack, is_available_now')
        .eq('id', item.id)
        .maybeSingle()
        .then(({ data, error }) => {
          if (error || !data) {
            console.error('[Cart] Background availability verification failed:', error);
            return;
          }
          const verifiedStock = Number(
            (data.variant_stock as Record<string, number> | null)?.[item.size || 'Standard']
            ?? data.stock
            ?? 0
          );
          if (verifiedStock < existingQuantity + requestedQuantity
            || ((data.is_bite || data.is_snack) && data.is_available_now === false)) {
            console.warn('[Cart] Live availability changed after adding:', item.id);
          }
        });
      void (async () => {
        const { data: { session } } = await supabase.auth.getSession();
        const anonId = localStorage.getItem('ob_anonymous_id');
        void OB_OS.track('ADD_TO_CART', {
          userId: session?.user?.id,
          anonymousId: anonId || undefined,
          productId: item.id,
          amount: item.price,
          details: { name: item.name, category: item.category, size: item.size, addons: item.addons?.map(addon => addon.name) || [] }
        });
      })();
    }
    return { ok: true };
  };

  const addBundleToCart = (items: CartItem[]) => {
    if (items.length > 0) {
      const currentCount = cart.reduce((total, cartItem) => total + Math.max(0, cartItem.quantity), 0);
      const addedCount = items.reduce((total, item) => total + (Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1), 0);
      announceChristmasCartAdd(
        items.length === 1 ? items[0].name : `${items.length} items`,
        currentCount + addedCount,
        items.length === 1 ? items[0].image : undefined
      );
      announceCartMotion('to-cart', items[0]);
    }
    setCart((prevCart) => {
      let newCart = [...prevCart];
      items.forEach(item => {
          const quantity = Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
          const cartKey = getCartKey(item);
          const existingIndex = newCart.findIndex(c => getCartKey(c) === cartKey);
          if (existingIndex >= 0) {
              newCart = newCart.map((cartItem, index) => {
                if (index !== existingIndex) return cartItem;
                const nextQuantity = cartItem.quantity + quantity;
                return { ...cartItem, quantity: nextQuantity, price: getUnitPrice(cartItem, nextQuantity) };
              });
          } else {
              newCart.push({
                ...item,
                cart_key: cartKey,
                base_price: item.base_price ?? item.price,
                quantity,
                price: getUnitPrice(item, quantity)
              });
          }
      });
      return newCart;
    });
  };

  const replaceCart = (items: unknown) => {
    const recoveredItems = normalizeRecoveredCart(items);
    if (!recoveredItems) return false;
    setCart(recoveredItems);
    return true;
  };

  const removeFromCart = (id: number, cartKey?: string) => {
    const removedItem = cart.find(item => cartKey ? getCartKey(item) === cartKey : item.id === id);
    if (removedItem) announceCartMotion('to-catalog', removedItem, cartKey);
    setCart((prevCart) => prevCart.filter((item) => cartKey ? getCartKey(item) !== cartKey : item.id !== id));
  };

  const clearCart = () => {
    setCart([]);
    localStorage.removeItem("cart");
  };

  const updateQuantity = (id: number, quantity: number, cartKey?: string) => {
    setCart((prevCart) =>
      prevCart.map((item) => {
        if (cartKey ? getCartKey(item) === cartKey : item.id === id) {
            const newQty = Math.max(1, quantity);
            return { ...item, quantity: newQty, price: getUnitPrice(item, newQty) };
        }
        return item;
      })
    );
  };

  const toggleCompare = (item: Product) => {
      setCompareList(prev => {
          const exists = prev.find(p => p.id === item.id);
          if (exists) return prev.filter(p => p.id !== item.id);
          if (prev.length >= 2) return [prev[1], item]; // Max 2 items
          return [...prev, item];
      });
  };

  return (
    <CartContext.Provider
      value={{ cart, compareList, addToCart, addBundleToCart, replaceCart, toggleCompare, removeFromCart, clearCart, updateQuantity }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
};
