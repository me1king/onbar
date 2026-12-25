import { NextResponse } from 'next/server';
import {
  DRINK_QUIZ_QUESTIONS,
  DRINK_QUIZ_RULE_ANSWER_KEYS,
  type DrinkQuizRuleAnswerKey
} from '@/lib/drinkQuiz';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type RuleInput = {
  product_id: number;
  answer_key: DrinkQuizRuleAnswerKey;
  answer_value: string;
  priority: number;
  ad_label: string | null;
};

function isRule(value: unknown): value is RuleInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rule = value as Record<string, unknown>;
  const question = DRINK_QUIZ_QUESTIONS.find(item => item.key === rule.answer_key);
  return Number.isSafeInteger(rule.product_id)
    && Number(rule.product_id) > 0
    && DRINK_QUIZ_RULE_ANSWER_KEYS.some(key => key === rule.answer_key)
    && Boolean(question)
    && (question?.options as readonly string[]).includes(String(rule.answer_value))
    && Number.isSafeInteger(rule.priority)
    && Number(rule.priority) >= 1
    && Number(rule.priority) <= 1000
    && (rule.ad_label === null || (typeof rule.ad_label === 'string' && rule.ad_label.length <= 120));
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_inventory')) {
    return NextResponse.json({ error: 'Inventory management access required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side product database access is not configured.' }, { status: 503 });

  const { data, error } = await database
    .from('drink_quiz_product_rules')
    .select('product_id,answer_key,answer_value,priority,ad_label')
    .order('priority', { ascending: true })
    .limit(5000);
  if (error) {
    console.error('[DrinkQuizAdmin] Could not load curated rules:', error);
    const missingMigration = error.code === '42P01' || error.code === 'PGRST205';
    return NextResponse.json({
      error: missingMigration
        ? 'Apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql before configuring curated quiz products.'
        : 'Curated drink quiz rules could not be loaded.'
    }, { status: 503 });
  }
  return NextResponse.json({ rules: data || [] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This request must come from the admin site.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_inventory')) {
    return NextResponse.json({ error: 'Inventory management access required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side product database access is not configured.' }, { status: 503 });

  let body: { rules?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid quiz merchandising payload is required.' }, { status: 400 });
  }
  if (!Array.isArray(body.rules) || body.rules.length > 5000 || !body.rules.every(isRule)) {
    return NextResponse.json({ error: 'Each rule needs a valid product, quiz answer, priority from 1–1,000, and ad label up to 120 characters.' }, { status: 400 });
  }
  const identities = new Set<string>();
  for (const rule of body.rules) {
    const identity = `${rule.product_id}:${rule.answer_key}:${rule.answer_value}`;
    if (identities.has(identity)) {
      return NextResponse.json({ error: 'A product cannot have duplicate rules for the same quiz answer.' }, { status: 400 });
    }
    identities.add(identity);
  }

  const { error } = await database.rpc('replace_drink_quiz_product_rules', { p_rules: body.rules });
  if (error) {
    console.error('[DrinkQuizAdmin] Could not save curated rules:', error);
    const missingMigration = error.code === '42883' || error.code === 'PGRST202' || error.code === '42P01';
    return NextResponse.json({
      error: missingMigration
        ? 'Apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql before saving curated quiz products.'
        : error.code === '23514'
          ? 'Apply supabase/DRINK_QUIZ_RULE_ANSWERS_MIGRATION.sql to enable all quiz-answer product rules.'
        : 'Curated quiz products could not be saved. Check that each selected product still exists.'
    }, { status: 503 });
  }
  return NextResponse.json({ ok: true, ruleCount: body.rules.length });
}
