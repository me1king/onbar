import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS,
  DRINK_QUIZ_QUESTIONS,
  isDrinkQuizSnackProduct,
  type DrinkQuizExperimentAnswerKey
} from '@/lib/drinkQuiz';
import { isStorefrontProductVisible } from '@/lib/productVisibility';

export const dynamic = 'force-dynamic';

type ExperimentInput = {
  name: string;
  hypothesis: string;
  answer_key: DrinkQuizExperimentAnswerKey;
  answer_value: string;
  product_a_id: number;
  product_b_id: number;
};

function isExperimentInput(value: unknown): value is ExperimentInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const question = DRINK_QUIZ_QUESTIONS.find(item => item.key === input.answer_key);
  return typeof input.name === 'string' && input.name.trim().length > 0 && input.name.trim().length <= 120
    && typeof input.hypothesis === 'string' && input.hypothesis.trim().length > 0 && input.hypothesis.trim().length <= 500
    && DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS.some(key => key === input.answer_key)
    && Boolean(question)
    && (question?.options as readonly string[]).includes(String(input.answer_value))
    && Number.isSafeInteger(input.product_a_id) && Number(input.product_a_id) > 0
    && Number.isSafeInteger(input.product_b_id) && Number(input.product_b_id) > 0
    && input.product_a_id !== input.product_b_id;
}

function missingMigration(error: { code?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205';
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This request must come from the admin site.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing management access required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side experiment database access is not configured.' }, { status: 503 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid experiment setup is required.' }, { status: 400 });
  }
  if (!isExperimentInput(body)) {
    return NextResponse.json({ error: 'Enter a name, hypothesis, valid quiz answer, and two different products.' }, { status: 400 });
  }

  const productResult = await database.from('products')
    .select('id,name,price,category,sub_category,stock,variant_stock,is_bite,is_snack,is_souvenir,status,hide_product,is_available_now')
    .in('id', [body.product_a_id, body.product_b_id]);
  if (productResult.error) {
    console.error('[DrinkQuizExperiments] Could not verify experiment products:', productResult.error);
    return NextResponse.json({ error: 'Experiment products could not be verified against the live catalog.' }, { status: 503 });
  }
  const products = productResult.data || [];
  const productById = new Map(products.map(product => [Number(product.id), product]));
  const productA = productById.get(body.product_a_id);
  const productB = productById.get(body.product_b_id);
  const eligibleProductIds = new Set(products
    .filter(product => isStorefrontProductVisible(product)
      && product.is_souvenir !== true
      && (Number(product.stock || 0) > 0
        || Object.values(product.variant_stock || {}).some(stock => Number(stock) > 0)))
    .map(product => Number(product.id)));
  if (!productA || !productB
    || !eligibleProductIds.has(body.product_a_id) || !eligibleProductIds.has(body.product_b_id)) {
    return NextResponse.json({ error: 'Both experiment products must be visible and have stock available.' }, { status: 400 });
  }
  const productAIsSnack = isDrinkQuizSnackProduct(productA);
  const productBIsSnack = isDrinkQuizSnackProduct(productB);
  if (productAIsSnack !== productBIsSnack
    || (productAIsSnack && (body.answer_key !== 'snack' || body.answer_value === 'No snack, thanks'))) {
    return NextResponse.json({
      error: 'Compare two products of the same type. Snack tests must target a snack preference other than “No snack, thanks.”'
    }, { status: 400 });
  }

  const { data, error } = await database.from('drink_quiz_experiments')
    .insert({
      name: body.name.trim(),
      hypothesis: body.hypothesis.trim(),
      answer_key: body.answer_key,
      answer_value: body.answer_value,
      product_a_id: body.product_a_id,
      product_b_id: body.product_b_id,
      status: 'running'
    })
    .select('id,name,hypothesis,answer_key,answer_value,product_a_id,product_b_id,status,created_at')
    .single();
  if (error) {
    console.error('[DrinkQuizExperiments] Could not start experiment:', error);
    if (missingMigration(error)) {
      return NextResponse.json({ error: 'Apply supabase/DRINK_QUIZ_EXPERIMENTS_MIGRATION.sql before starting A/B tests.' }, { status: 503 });
    }
    if (error.code === '23514') {
      return NextResponse.json({ error: 'Apply supabase/DRINK_QUIZ_EXPERIMENTS_ANSWERS_MIGRATION.sql to enable these A/B audience answers.' }, { status: 503 });
    }
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Another quiz A/B test is already running. Pause or complete it first.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The quiz A/B test could not be started.' }, { status: 503 });
  }
  return NextResponse.json({ experiment: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This request must come from the admin site.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing management access required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side experiment database access is not configured.' }, { status: 503 });

  let body: { id?: unknown; status?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid experiment update is required.' }, { status: 400 });
  }
  if (typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id)
    || !['running', 'paused', 'completed'].includes(String(body.status))) {
    return NextResponse.json({ error: 'Choose a valid experiment and status.' }, { status: 400 });
  }

  const { data: current, error: readError } = await database.from('drink_quiz_experiments')
    .select('id,status')
    .eq('id', body.id)
    .maybeSingle();
  if (readError) {
    console.error('[DrinkQuizExperiments] Could not load experiment:', readError);
    return NextResponse.json({
      error: missingMigration(readError)
        ? 'Apply supabase/DRINK_QUIZ_EXPERIMENTS_MIGRATION.sql before managing A/B tests.'
        : 'The quiz A/B test could not be loaded.'
    }, { status: 503 });
  }
  if (!current) return NextResponse.json({ error: 'The quiz A/B test was not found.' }, { status: 404 });
  const allowedTransitions: Record<string, string[]> = {
    running: ['paused', 'completed'],
    paused: ['running', 'completed'],
    completed: []
  };
  if (!allowedTransitions[current.status]?.includes(String(body.status))) {
    return NextResponse.json({ error: 'That A/B test status change is not allowed.' }, { status: 409 });
  }

  const { data, error } = await database.from('drink_quiz_experiments')
    .update({ status: body.status, updated_at: new Date().toISOString() })
    .eq('id', body.id)
    .select('id,status')
    .single();
  if (error) {
    console.error('[DrinkQuizExperiments] Could not update experiment:', error);
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Another quiz A/B test is already running. Pause or complete it first.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The quiz A/B test could not be updated.' }, { status: 503 });
  }
  return NextResponse.json({ experiment: data });
}
