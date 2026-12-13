-- Merchant-managed wholesale buyer accounts, private price lists and quote requests.
-- Apply after MIDNIGHT_MARKET_FOUNDATION.sql and MIDNIGHT_MARKET_MERCHANT_STUDIO_MIGRATION.sql.
-- This workflow records quote requests only; it does not create orders or payment terms.

BEGIN;

CREATE TABLE IF NOT EXISTS public.mm_wholesale_buyer_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL CHECK (length(trim(business_name)) BETWEEN 2 AND 160),
  contact_name TEXT NOT NULL CHECK (length(trim(contact_name)) BETWEEN 2 AND 160),
  contact_email TEXT NOT NULL CHECK (length(trim(contact_email)) BETWEEN 3 AND 254),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  UNIQUE (merchant_id, user_id),
  UNIQUE (merchant_id, id)
);

CREATE INDEX IF NOT EXISTS mm_wholesale_buyer_accounts_merchant_idx
  ON public.mm_wholesale_buyer_accounts (merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS mm_wholesale_buyer_accounts_user_idx
  ON public.mm_wholesale_buyer_accounts (user_id, status);

CREATE TABLE IF NOT EXISTS public.mm_wholesale_price_lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  buyer_account_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  updated_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (buyer_account_id),
  UNIQUE (merchant_id, id),
  FOREIGN KEY (merchant_id, buyer_account_id)
    REFERENCES public.mm_wholesale_buyer_accounts(merchant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.mm_wholesale_price_list_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  price_list_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES public.mm_products(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES public.mm_product_variants(id) ON DELETE CASCADE,
  price_minor BIGINT NOT NULL CHECK (price_minor BETWEEN 1 AND 1000000000000),
  minimum_order_quantity INTEGER NOT NULL CHECK (minimum_order_quantity BETWEEN 1 AND 100000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (price_list_id, variant_id),
  FOREIGN KEY (merchant_id, price_list_id)
    REFERENCES public.mm_wholesale_price_lists(merchant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mm_wholesale_price_list_items_merchant_idx
  ON public.mm_wholesale_price_list_items (merchant_id, price_list_id);
CREATE INDEX IF NOT EXISTS mm_wholesale_price_list_items_product_idx
  ON public.mm_wholesale_price_list_items (product_id, variant_id);

CREATE TABLE IF NOT EXISTS public.mm_wholesale_quote_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  buyer_account_id UUID NOT NULL,
  buyer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  buyer_note TEXT CHECK (buyer_note IS NULL OR length(buyer_note) <= 1000),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'responded', 'declined', 'closed')),
  merchant_response TEXT CHECK (merchant_response IS NULL OR length(merchant_response) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  FOREIGN KEY (merchant_id, buyer_account_id)
    REFERENCES public.mm_wholesale_buyer_accounts(merchant_id, id) ON DELETE CASCADE,
  UNIQUE (merchant_id, id)
);

CREATE INDEX IF NOT EXISTS mm_wholesale_quote_requests_merchant_idx
  ON public.mm_wholesale_quote_requests (merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS mm_wholesale_quote_requests_buyer_idx
  ON public.mm_wholesale_quote_requests (buyer_account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.mm_wholesale_quote_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES public.mm_products(id) ON DELETE RESTRICT,
  variant_id UUID NOT NULL REFERENCES public.mm_product_variants(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  variant_label TEXT,
  requested_quantity INTEGER NOT NULL CHECK (requested_quantity BETWEEN 1 AND 100000),
  minimum_order_quantity INTEGER NOT NULL CHECK (minimum_order_quantity BETWEEN 1 AND 100000),
  private_price_minor BIGINT NOT NULL CHECK (private_price_minor BETWEEN 1 AND 1000000000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (merchant_id, request_id)
    REFERENCES public.mm_wholesale_quote_requests(merchant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mm_wholesale_quote_request_items_request_idx
  ON public.mm_wholesale_quote_request_items (request_id);

CREATE TABLE IF NOT EXISTS public.mm_wholesale_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES public.mm_merchants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email TEXT,
  action TEXT NOT NULL CHECK (action IN (
    'buyer_access_requested', 'buyer_access_approved', 'buyer_access_declined',
    'price_list_saved', 'quote_requested', 'quote_responded', 'quote_declined', 'quote_closed'
  )),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('buyer_account', 'price_list', 'quote_request')),
  resource_id UUID NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mm_wholesale_audit_events_merchant_idx
  ON public.mm_wholesale_audit_events (merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mm_wholesale_audit_events_resource_idx
  ON public.mm_wholesale_audit_events (resource_type, resource_id, created_at DESC);

ALTER TABLE public.mm_wholesale_buyer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_wholesale_price_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_wholesale_price_list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_wholesale_quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_wholesale_quote_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mm_wholesale_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.mm_wholesale_buyer_accounts,
  public.mm_wholesale_price_lists,
  public.mm_wholesale_price_list_items,
  public.mm_wholesale_quote_requests,
  public.mm_wholesale_quote_request_items,
  public.mm_wholesale_audit_events
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.mm_wholesale_buyer_accounts,
  public.mm_wholesale_price_lists,
  public.mm_wholesale_price_list_items,
  public.mm_wholesale_quote_requests,
  public.mm_wholesale_quote_request_items,
  public.mm_wholesale_audit_events
TO service_role;

CREATE OR REPLACE FUNCTION public.mm_save_wholesale_price_list(
  p_merchant_id UUID,
  p_buyer_account_id UUID,
  p_actor_user_id UUID,
  p_actor_email TEXT,
  p_items JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.mm_wholesale_buyer_accounts%ROWTYPE;
  v_list_id UUID;
  v_item JSONB;
  v_product_id UUID;
  v_variant_id UUID;
  v_price_minor BIGINT;
  v_minimum_quantity INTEGER;
  v_item_count INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.mm_merchant_memberships membership
    JOIN public.mm_merchants merchant ON merchant.id = membership.merchant_id
    WHERE membership.merchant_id = p_merchant_id
      AND membership.user_id = p_actor_user_id
      AND membership.status = 'active'
      AND membership.role IN ('owner', 'manager')
      AND merchant.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'An approved merchant owner or manager is required.';
  END IF;

  SELECT * INTO v_account
  FROM public.mm_wholesale_buyer_accounts
  WHERE merchant_id = p_merchant_id AND id = p_buyer_account_id
  FOR UPDATE;
  IF NOT FOUND OR v_account.status <> 'approved' THEN
    RAISE EXCEPTION 'An approved buyer account for this merchant is required.';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Add between 1 and 200 private price list items.';
  END IF;

  INSERT INTO public.mm_wholesale_price_lists (
    merchant_id, buyer_account_id, created_by, updated_by
  ) VALUES (
    p_merchant_id, p_buyer_account_id, p_actor_user_id, p_actor_user_id
  )
  ON CONFLICT (buyer_account_id) DO UPDATE
    SET status = 'active', updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO v_list_id;

  DELETE FROM public.mm_wholesale_price_list_items WHERE price_list_id = v_list_id;
  v_item_count := 0;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
      OR coalesce(v_item->>'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR coalesce(v_item->>'variantId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR coalesce(v_item->>'priceMinor', '') !~ '^[0-9]+$'
      OR coalesce(v_item->>'minimumOrderQuantity', '') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Check each product, price and minimum order quantity.';
    END IF;
    v_product_id := (v_item->>'productId')::UUID;
    v_variant_id := (v_item->>'variantId')::UUID;
    v_price_minor := (v_item->>'priceMinor')::BIGINT;
    v_minimum_quantity := (v_item->>'minimumOrderQuantity')::INTEGER;
    IF v_price_minor NOT BETWEEN 1 AND 1000000000000
      OR v_minimum_quantity NOT BETWEEN 1 AND 100000 THEN
      RAISE EXCEPTION 'Check each product price and minimum order quantity.';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.mm_products product
      JOIN public.mm_product_variants variant ON variant.product_id = product.id
      WHERE product.id = v_product_id
        AND product.merchant_id = p_merchant_id
        AND product.status = 'published'
        AND variant.id = v_variant_id
        AND variant.active = true
    ) THEN
      RAISE EXCEPTION 'Every listed product must be published and belong to this merchant.';
    END IF;
    INSERT INTO public.mm_wholesale_price_list_items (
      merchant_id, price_list_id, product_id, variant_id, price_minor, minimum_order_quantity
    ) VALUES (
      p_merchant_id, v_list_id, v_product_id, v_variant_id, v_price_minor, v_minimum_quantity
    );
    v_item_count := v_item_count + 1;
  END LOOP;

  INSERT INTO public.mm_wholesale_audit_events (
    merchant_id, actor_user_id, actor_email, action, resource_type, resource_id, details
  ) VALUES (
    p_merchant_id, p_actor_user_id, NULLIF(trim(p_actor_email), ''),
    'price_list_saved', 'price_list', v_list_id,
    jsonb_build_object('buyer_account_id', p_buyer_account_id, 'item_count', v_item_count)
  );
  RETURN v_list_id;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_save_wholesale_price_list(UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_save_wholesale_price_list(UUID, UUID, UUID, TEXT, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.mm_create_wholesale_quote_request(
  p_buyer_account_id UUID,
  p_buyer_user_id UUID,
  p_buyer_note TEXT,
  p_items JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.mm_wholesale_buyer_accounts%ROWTYPE;
  v_list_id UUID;
  v_request_id UUID;
  v_item JSONB;
  v_product_id UUID;
  v_variant_id UUID;
  v_quantity INTEGER;
  v_price_minor BIGINT;
  v_minimum_quantity INTEGER;
  v_product_name TEXT;
  v_variant_label TEXT;
BEGIN
  SELECT account.* INTO v_account
  FROM public.mm_wholesale_buyer_accounts account
  JOIN public.mm_merchants merchant ON merchant.id = account.merchant_id
  WHERE account.id = p_buyer_account_id
    AND account.user_id = p_buyer_user_id
    AND account.status = 'approved'
    AND merchant.status = 'approved'
  FOR UPDATE OF account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An approved buyer account is required to request a quote.';
  END IF;
  IF length(coalesce(p_buyer_note, '')) > 1000
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Add 1–100 products and a note of 1000 characters or fewer.';
  END IF;

  SELECT id INTO v_list_id
  FROM public.mm_wholesale_price_lists
  WHERE merchant_id = v_account.merchant_id
    AND buyer_account_id = v_account.id
    AND status = 'active';
  IF v_list_id IS NULL THEN
    RAISE EXCEPTION 'This merchant has not published a private price list for your account.';
  END IF;

  INSERT INTO public.mm_wholesale_quote_requests (
    merchant_id, buyer_account_id, buyer_user_id, buyer_note
  ) VALUES (
    v_account.merchant_id, v_account.id, p_buyer_user_id, NULLIF(trim(p_buyer_note), '')
  )
  RETURNING id INTO v_request_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
      OR coalesce(v_item->>'productId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR coalesce(v_item->>'variantId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR coalesce(v_item->>'quantity', '') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Check each requested product and quantity.';
    END IF;
    v_product_id := (v_item->>'productId')::UUID;
    v_variant_id := (v_item->>'variantId')::UUID;
    v_quantity := (v_item->>'quantity')::INTEGER;
    SELECT item.price_minor, item.minimum_order_quantity, product.name,
      NULLIF(concat_ws(' / ', variant.size, variant.color), '')
    INTO v_price_minor, v_minimum_quantity, v_product_name, v_variant_label
    FROM public.mm_wholesale_price_list_items item
    JOIN public.mm_products product
      ON product.id = item.product_id AND product.merchant_id = item.merchant_id
    JOIN public.mm_product_variants variant
      ON variant.id = item.variant_id AND variant.product_id = product.id
    WHERE item.merchant_id = v_account.merchant_id
      AND item.price_list_id = v_list_id
      AND item.product_id = v_product_id
      AND item.variant_id = v_variant_id
      AND product.status = 'published'
      AND variant.active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A requested product is not on your active private price list.';
    END IF;
    IF v_quantity NOT BETWEEN v_minimum_quantity AND 100000 THEN
      RAISE EXCEPTION 'Each requested quantity must meet its published minimum order quantity.';
    END IF;
    INSERT INTO public.mm_wholesale_quote_request_items (
      merchant_id, request_id, product_id, variant_id, product_name, variant_label,
      requested_quantity, minimum_order_quantity, private_price_minor
    ) VALUES (
      v_account.merchant_id, v_request_id, v_product_id, v_variant_id, v_product_name,
      v_variant_label, v_quantity, v_minimum_quantity, v_price_minor
    );
  END LOOP;

  INSERT INTO public.mm_wholesale_audit_events (
    merchant_id, actor_user_id, actor_email, action, resource_type, resource_id, details
  ) VALUES (
    v_account.merchant_id, p_buyer_user_id, v_account.contact_email,
    'quote_requested', 'quote_request', v_request_id,
    jsonb_build_object('item_count', jsonb_array_length(p_items))
  );
  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_create_wholesale_quote_request(UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_create_wholesale_quote_request(UUID, UUID, TEXT, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.mm_request_wholesale_buyer_access(
  p_merchant_slug TEXT,
  p_user_id UUID,
  p_business_name TEXT,
  p_contact_name TEXT,
  p_contact_email TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id UUID;
  v_account_id UUID;
BEGIN
  SELECT id INTO v_merchant_id
  FROM public.mm_merchants
  WHERE slug = lower(trim(p_merchant_slug)) AND status = 'approved';
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Choose an approved Midnight Market merchant.';
  END IF;
  IF length(trim(coalesce(p_business_name, ''))) NOT BETWEEN 2 AND 160
    OR length(trim(coalesce(p_contact_name, ''))) NOT BETWEEN 2 AND 160
    OR length(trim(coalesce(p_contact_email, ''))) NOT BETWEEN 3 AND 254 THEN
    RAISE EXCEPTION 'Check the buyer business and contact details.';
  END IF;
  INSERT INTO public.mm_wholesale_buyer_accounts (
    merchant_id, user_id, business_name, contact_name, contact_email
  ) VALUES (
    v_merchant_id, p_user_id, trim(p_business_name), trim(p_contact_name), lower(trim(p_contact_email))
  )
  RETURNING id INTO v_account_id;
  INSERT INTO public.mm_wholesale_audit_events (
    merchant_id, actor_user_id, actor_email, action, resource_type, resource_id, details
  ) VALUES (
    v_merchant_id, p_user_id, lower(trim(p_contact_email)),
    'buyer_access_requested', 'buyer_account', v_account_id,
    jsonb_build_object('business_name', trim(p_business_name))
  );
  RETURN v_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_request_wholesale_buyer_access(TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_request_wholesale_buyer_access(TEXT, UUID, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.mm_review_wholesale_buyer_account(
  p_merchant_id UUID,
  p_buyer_account_id UUID,
  p_actor_user_id UUID,
  p_actor_email TEXT,
  p_approve BOOLEAN
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.mm_wholesale_buyer_accounts%ROWTYPE;
  v_status TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.mm_merchant_memberships membership
    JOIN public.mm_merchants merchant ON merchant.id = membership.merchant_id
    WHERE membership.merchant_id = p_merchant_id
      AND membership.user_id = p_actor_user_id
      AND membership.status = 'active'
      AND membership.role IN ('owner', 'manager')
      AND merchant.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'An approved merchant owner or manager is required.';
  END IF;
  SELECT * INTO v_account
  FROM public.mm_wholesale_buyer_accounts
  WHERE merchant_id = p_merchant_id AND id = p_buyer_account_id
  FOR UPDATE;
  IF NOT FOUND OR v_account.status <> 'pending' THEN
    RAISE EXCEPTION 'This buyer application is no longer pending.';
  END IF;
  v_status := CASE WHEN p_approve THEN 'approved' ELSE 'declined' END;
  UPDATE public.mm_wholesale_buyer_accounts
  SET status = v_status, reviewed_by = p_actor_user_id, reviewed_at = now()
  WHERE id = p_buyer_account_id;
  INSERT INTO public.mm_wholesale_audit_events (
    merchant_id, actor_user_id, actor_email, action, resource_type, resource_id, details
  ) VALUES (
    p_merchant_id, p_actor_user_id, NULLIF(trim(p_actor_email), ''),
    CASE WHEN p_approve THEN 'buyer_access_approved' ELSE 'buyer_access_declined' END,
    'buyer_account', p_buyer_account_id, jsonb_build_object('status', v_status)
  );
  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_review_wholesale_buyer_account(UUID, UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_review_wholesale_buyer_account(UUID, UUID, UUID, TEXT, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.mm_respond_to_wholesale_quote_request(
  p_merchant_id UUID,
  p_request_id UUID,
  p_actor_user_id UUID,
  p_actor_email TEXT,
  p_action TEXT,
  p_response TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.mm_wholesale_quote_requests%ROWTYPE;
  v_status TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.mm_merchant_memberships membership
    JOIN public.mm_merchants merchant ON merchant.id = membership.merchant_id
    WHERE membership.merchant_id = p_merchant_id
      AND membership.user_id = p_actor_user_id
      AND membership.status = 'active'
      AND membership.role IN ('owner', 'manager')
      AND merchant.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'An approved merchant owner or manager is required.';
  END IF;
  IF p_action NOT IN ('respond', 'decline') OR length(coalesce(p_response, '')) > 1000
    OR (p_action = 'respond' AND length(trim(coalesce(p_response, ''))) < 1) THEN
    RAISE EXCEPTION 'Provide a quote response of up to 1000 characters.';
  END IF;
  SELECT * INTO v_request
  FROM public.mm_wholesale_quote_requests
  WHERE merchant_id = p_merchant_id AND id = p_request_id
  FOR UPDATE;
  IF NOT FOUND OR v_request.status <> 'submitted' THEN
    RAISE EXCEPTION 'This quote request is no longer awaiting a response.';
  END IF;
  v_status := CASE WHEN p_action = 'respond' THEN 'responded' ELSE 'declined' END;
  UPDATE public.mm_wholesale_quote_requests
  SET status = v_status, merchant_response = NULLIF(trim(p_response), ''), responded_at = now()
  WHERE id = p_request_id;
  INSERT INTO public.mm_wholesale_audit_events (
    merchant_id, actor_user_id, actor_email, action, resource_type, resource_id, details
  ) VALUES (
    p_merchant_id, p_actor_user_id, NULLIF(trim(p_actor_email), ''),
    CASE WHEN p_action = 'respond' THEN 'quote_responded' ELSE 'quote_declined' END,
    'quote_request', p_request_id, jsonb_build_object('status', v_status)
  );
  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_respond_to_wholesale_quote_request(UUID, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_respond_to_wholesale_quote_request(UUID, UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
