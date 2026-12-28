import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { assignDrinkQuizExperimentVariant } from '@/lib/drinkQuizExperiments';
import { createMarketingUnsubscribeToken } from '@/lib/marketingUnsubscribe';
import { sendTransactionalEmail, getTransactionalEmailConfig } from '@/lib/jmsurfMail.server';
import {
  DRINK_QUIZ_QUESTIONS,
  DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS,
  isValidDrinkQuizAnswers,
  recommendDrinkQuizProducts,
  type DrinkQuizExperimentAnswerKey,
  type DrinkQuizProduct,
  type DrinkQuizProductRule
} from '@/lib/drinkQuiz';
import { getPublicBaseUrl } from '@/lib/utils';
import { isStorefrontProductVisible } from '@/lib/productVisibility';

export const dynamic = 'force-dynamic';

const PRODUCT_COLUMNS = 'id,name,price,description,short_description,image_url,category,sub_category,brand,stock,sizes,size_label,variant_prices,variant_stock,beverage_specs,sensory_metrics,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now,created_at';
const LEGACY_PRODUCT_COLUMNS = 'id,name,price,description,short_description,image_url,category,sub_category,brand,stock,sizes,size_label,variant_prices,variant_stock,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now';

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character] || character);
}

function readAttribution(value: unknown) {
  if (value === undefined) return { source: 'Direct', campaign: 'Direct', content: '' };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const source = typeof record.source === 'string' ? record.source.trim() : null;
  const campaign = typeof record.campaign === 'string' ? record.campaign.trim() : null;
  const content = typeof record.content === 'string' ? record.content.trim() : null;
  if (source === null || campaign === null || content === null
    || source.length > 100 || campaign.length > 120 || content.length > 120) return null;
  return {
    source: source || 'Direct',
    campaign: campaign || 'Direct',
    content
  };
}

function isExperimentAnswerKey(value: unknown): value is DrinkQuizExperimentAnswerKey {
  return DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS.some(key => key === value);
}

function getServiceDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export async function GET() {
  const database = getServiceDatabase();
  if (!database) {
    return NextResponse.json({ error: 'The drink finder is not connected to the product database.' }, { status: 503 });
  }
  let { data, error } = await database.from('products')
    .select(PRODUCT_COLUMNS)
    .or('hide_product.is.null,hide_product.eq.false')
    .or('is_available_now.is.null,is_available_now.eq.true')
    .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
    .order('created_at', { ascending: false })
    .limit(500)
    .abortSignal(AbortSignal.timeout(8_000))
    .returns<DrinkQuizProduct[]>();
  if (error && ['42703', 'PGRST204'].includes(error.code || '')
    && /beverage_specs|sensory_metrics/i.test(error.message)) {
    ({ data, error } = await database.from('products')
      .select(LEGACY_PRODUCT_COLUMNS)
      .or('hide_product.is.null,hide_product.eq.false')
      .or('is_available_now.is.null,is_available_now.eq.true')
      .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
      .order('created_at', { ascending: false })
      .limit(500)
      .abortSignal(AbortSignal.timeout(8_000))
      .returns<DrinkQuizProduct[]>());
  }
  if (error) {
    console.error('[DrinkQuiz] Could not load catalog products:', error.message);
    return NextResponse.json({ error: 'The drink catalogue could not be loaded. Please try again.' }, { status: 503 });
  }
  const products = ((data || []) as unknown as DrinkQuizProduct[])
    .filter(isStorefrontProductVisible)
    .map(product => ({
      ...product,
      price: Number(product.price),
      stock: Number(product.stock || 0)
    }));
  return NextResponse.json({ products }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid drink finder request is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid drink finder request is required.' }, { status: 400 });
  }
  if (body.ageConfirmed !== true) {
    return NextResponse.json({ error: 'Please confirm that you are 18 or older to continue.' }, { status: 400 });
  }
  if (!isValidDrinkQuizAnswers(body.answers)) {
    return NextResponse.json({ error: 'Please answer each drink finder question using the available choices.' }, { status: 400 });
  }
  const excludeProductIds = body.excludeProductIds === undefined ? [] : body.excludeProductIds;
  if (!Array.isArray(excludeProductIds) || excludeProductIds.length > 500
    || !excludeProductIds.every(id => Number.isSafeInteger(id) && Number(id) > 0)) {
    return NextResponse.json({ error: 'Product swaps must contain valid product IDs.' }, { status: 400 });
  }
  const requestedQuizSessionId = body.quizSessionId;
  if (requestedQuizSessionId !== undefined
    && (typeof requestedQuizSessionId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedQuizSessionId))) {
    return NextResponse.json({ error: 'The quiz session identifier is invalid.' }, { status: 400 });
  }
  if (body.sendEmail !== undefined && typeof body.sendEmail !== 'boolean') {
    return NextResponse.json({ error: 'The email delivery preference is invalid.' }, { status: 400 });
  }
  if (body.analyticsAllowed !== undefined && typeof body.analyticsAllowed !== 'boolean') {
    return NextResponse.json({ error: 'The analytics preference is invalid.' }, { status: 400 });
  }
  const attribution = readAttribution(body.attribution);
  if (!attribution) {
    return NextResponse.json({ error: 'Quiz campaign attribution is invalid.' }, { status: 400 });
  }
  const consent = body.marketingConsent === true;
  const shouldSendEmail = consent && body.sendEmail !== false;
  const email = consent && typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const firstName = consent && typeof body.firstName === 'string' ? body.firstName.trim().slice(0, 80) : '';
  if (consent && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320 || !firstName)) {
    return NextResponse.json({ error: 'Enter your first name and a valid email address.' }, { status: 400 });
  }

  const database = getServiceDatabase();
  if (!database) {
    return NextResponse.json({ error: 'The drink finder could not connect to its database. Please try again.' }, { status: 503 });
  }
  let { data: catalog, error: catalogError } = await database.from('products')
    .select(PRODUCT_COLUMNS)
    .or('hide_product.is.null,hide_product.eq.false')
    .or('is_available_now.is.null,is_available_now.eq.true')
    .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
    .order('created_at', { ascending: false })
    .limit(500)
    .abortSignal(AbortSignal.timeout(8_000))
    .returns<DrinkQuizProduct[]>();
  if (catalogError && ['42703', 'PGRST204'].includes(catalogError.code || '')
    && /beverage_specs|sensory_metrics/i.test(catalogError.message)) {
    ({ data: catalog, error: catalogError } = await database.from('products')
      .select(LEGACY_PRODUCT_COLUMNS)
      .or('hide_product.is.null,hide_product.eq.false')
      .or('is_available_now.is.null,is_available_now.eq.true')
      .or('status.is.null,status.not.in.(draft,hidden,inactive,archived,deleted)')
      .order('created_at', { ascending: false })
      .limit(500)
      .abortSignal(AbortSignal.timeout(8_000))
      .returns<DrinkQuizProduct[]>());
  }
  if (catalogError) {
    console.error('[DrinkQuiz] Could not verify recommendation products:', catalogError.message);
    return NextResponse.json({ error: 'The live catalogue could not be checked. Please retry.' }, { status: 503 });
  }

  const quizSessionId = requestedQuizSessionId || randomUUID();
  const { data: ruleRows, error: rulesError } = await database
    .from('drink_quiz_product_rules')
    .select('product_id,answer_key,answer_value,priority,ad_label');
  const missingRulesMigration = Boolean(rulesError
    && (rulesError.code === '42P01' || rulesError.code === 'PGRST205'));
  if (rulesError && !missingRulesMigration) {
    console.error('[DrinkQuiz] Could not load curated product rules:', rulesError.message);
    return NextResponse.json({ error: 'Drink finder merchandising rules could not be loaded. Please try again.' }, { status: 503 });
  }
  if (missingRulesMigration) {
    console.warn('[DrinkQuiz] Curated product rules are unavailable; apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql.');
  }
  let rules = (ruleRows || []) as DrinkQuizProductRule[];
  let experiment: {
    id: string;
    name: string;
    variant: 'A' | 'B';
    product_id: number;
    answer_key: DrinkQuizExperimentAnswerKey;
    answer_value: string;
  } | null = null;
  if (body.analyticsAllowed === true) {
    const { data: activeExperiment, error: experimentError } = await database
      .from('drink_quiz_experiments')
      .select('id,name,answer_key,answer_value,product_a_id,product_b_id')
      .eq('status', 'running')
      .maybeSingle();
    const missingExperimentsMigration = Boolean(experimentError
      && (experimentError.code === '42P01' || experimentError.code === 'PGRST205'));
    if (experimentError && !missingExperimentsMigration) {
      console.error('[DrinkQuiz] Could not load the active A/B test:', experimentError.message);
      return NextResponse.json({ error: 'Quiz recommendations could not be prepared. Please try again.' }, { status: 503 });
    }
    if (missingExperimentsMigration) {
      console.warn('[DrinkQuiz] A/B tests are unavailable; apply supabase/DRINK_QUIZ_EXPERIMENTS_MIGRATION.sql.');
    } else if (activeExperiment) {
      const answerKey = activeExperiment.answer_key;
      const question = DRINK_QUIZ_QUESTIONS.find(item => item.key === answerKey);
      if (!isExperimentAnswerKey(answerKey)
        || !question
        || !(question.options as readonly string[]).includes(activeExperiment.answer_value)) {
        console.error('[DrinkQuiz] The active A/B test contains an invalid quiz answer.');
        return NextResponse.json({ error: 'Quiz recommendations could not be prepared. Please try again.' }, { status: 503 });
      }
      if (body.answers[question.key] === activeExperiment.answer_value) {
        const variant = assignDrinkQuizExperimentVariant(activeExperiment.id, quizSessionId);
        const productId = Number(variant === 'A' ? activeExperiment.product_a_id : activeExperiment.product_b_id);
        const candidate = (catalog || []).find(product => Number(product.id) === productId);
        if (candidate && isStorefrontProductVisible(candidate) && candidate.is_souvenir !== true) {
          experiment = {
            id: activeExperiment.id,
            name: activeExperiment.name,
            variant,
            product_id: productId,
            answer_key: answerKey,
            answer_value: activeExperiment.answer_value
          };
          rules = rules.filter(rule => rule.product_id !== productId);
          rules.push({
            product_id: productId,
            answer_key: answerKey,
            answer_value: activeExperiment.answer_value,
            priority: 1,
            ad_label: `A/B test · Variant ${variant}`
          });
        }
      }
    }
  }
  const recommendations = recommendDrinkQuizProducts(
    (catalog || []).filter(isStorefrontProductVisible),
    body.answers,
    rules,
    excludeProductIds as number[]
  );
  const experimentWasShown = experiment !== null && recommendations.some(pick =>
    pick.product.id === experiment?.product_id
    && pick.adPriority === 1
    && pick.adLabel === `A/B test · Variant ${experiment.variant}`
  );
  let emailSent = false;
  let profileSaved = false;
  if (consent) {
    const picks = recommendations.map(pick => ({
      product_id: pick.product.id,
      name: pick.product.name,
      size: pick.size || null,
      price: pick.price,
      kind: pick.kind,
      reason: pick.reason,
      ...(experimentWasShown && experiment && pick.product.id === experiment.product_id
        ? { experiment_id: experiment.id, experiment_variant: experiment.variant }
        : {})
    }));
    const { error: saveError } = await database.rpc('save_drink_quiz_profile', {
      p_email: email,
      p_first_name: firstName,
      p_answers: body.answers,
      p_recommendations: picks,
      p_source: attribution.source,
      p_campaign: attribution.campaign,
      p_content: attribution.content
    });
    if (saveError) {
      console.error('[DrinkQuiz] Could not save consented profile:', saveError.message);
      return NextResponse.json({ error: 'Your preferences could not be saved. Please try again.' }, { status: 503 });
    }
    profileSaved = true;

    const emailConfig = getTransactionalEmailConfig();
    if (shouldSendEmail && recommendations.length && emailConfig.configured) {
      const origin = getPublicBaseUrl();
      const unsubscribeUrl = `${origin}/newsletter/unsubscribe?token=${encodeURIComponent(createMarketingUnsubscribeToken(email))}`;
      const picksHtml = recommendations.map(pick =>
        `<li style="margin:0 0 16px"><strong>${escapeHtml(pick.product.name)}</strong>${pick.size ? ` (${escapeHtml(pick.size)})` : ''} — KSh ${Math.round(pick.price).toLocaleString('en-KE')}<br><span style="color:#64748b">${escapeHtml(pick.reason)}</span><br><a href="${origin}/shop/${encodeURIComponent(String(pick.product.id))}">View this pick</a></li>`
      ).join('');
      const picksText = recommendations.map(pick =>
        `- ${pick.product.name}${pick.size ? ` (${pick.size})` : ''} — KSh ${Math.round(pick.price).toLocaleString('en-KE')}. ${pick.reason} ${origin}/shop/${pick.product.id}`
      ).join('\n');
      try {
        await sendTransactionalEmail({
          from: emailConfig.from,
          to: email,
          flowId: 'customer_recommendations',
          subject: `${firstName}, your Find Your Pour picks`,
          text: `Hi ${firstName},\n\nHere are your current picks:\n${picksText}\n\nYou received this because you opted in to Online Bar marketing emails. Unsubscribe: ${unsubscribeUrl}`,
          html: `<!doctype html><html lang="en"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;color:#1c140d"><h1>Your Find Your Pour picks</h1><p>Hi ${escapeHtml(firstName)}, here are your recommendations from today's in-stock catalogue:</p><ul>${picksHtml}</ul><p style="font-size:12px;color:#64748b">You received this promotional email because you opted in. <a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a></p></body></html>`,
        });
        emailSent = true;
      } catch (sendError) {
        console.error('[DrinkQuiz] Email delivery failed:', sendError);
      }
    }
  }

  return NextResponse.json({
    quizSessionId,
    merchandisingAvailable: !missingRulesMigration,
    experiment: experimentWasShown ? experiment : null,
    recommendations: recommendations.map(pick => ({
      product: {
        id: pick.product.id,
        name: pick.product.name,
        image_url: pick.product.image_url || '',
        description: pick.product.short_description || pick.product.description || '',
        category: pick.product.category || '',
        stock: pick.size
          ? Number(pick.product.variant_stock?.[pick.size] || 0)
          : Number(pick.product.stock || 0),
        variant_stock: pick.product.variant_stock || {},
        is_bite: pick.product.is_bite === true,
        is_snack: pick.product.is_snack === true
      },
      size: pick.size || '',
      price: pick.price,
      kind: pick.kind,
      reason: pick.reason,
      adLabel: pick.adLabel || '',
      adPriority: pick.adPriority ?? null
    })),
    profileSaved,
    emailSent
  });
}
