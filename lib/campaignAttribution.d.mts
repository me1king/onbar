export interface CampaignAttribution {
  source: string;
  medium: string;
  campaign: string;
  id: string | null;
  content: string | null;
}

export interface CampaignSession {
  id: string;
  source_channel: string | null;
  attribution_medium: string | null;
  campaign_id: string | null;
  analytics_consent: boolean;
}

export interface CampaignOrder {
  id: number | string;
  session_id: string | null;
  total_price: number | string | null;
  status: string | null;
  created_at: string;
}

export interface CampaignSpendEntry {
  id?: string;
  source: string;
  medium: string;
  campaign: string;
  spend_ksh: number | string;
  period_start: string;
  period_end: string;
}

export interface CampaignPerformanceRow {
  source: string;
  medium: string;
  campaign: string;
  sessions: number;
  convertedSessions: number;
  orders: number;
  revenue: number;
  spend: number;
  roas: number | null;
}

export function normalizeCampaignLabel(value: unknown, maxLength?: number): string | null;
export function resolveCampaignAttribution(
  searchParams: URLSearchParams,
  saved?: {
    source?: string | null;
    medium?: string | null;
    campaign?: string | null;
    id?: string | null;
    content?: string | null;
  } | null,
  referrer?: string
): CampaignAttribution;
export function summarizeCampaignPerformance(
  sessions: CampaignSession[],
  orders: CampaignOrder[],
  spendEntries: CampaignSpendEntry[],
  windowStart: string,
  windowEnd: string
): {
  campaigns: CampaignPerformanceRow[];
  totals: Omit<CampaignPerformanceRow, 'source' | 'medium' | 'campaign' | 'roas'> & { roas: number | null };
};
export function buildCampaignTrackingLink(input: {
  origin: string;
  destination: string;
  source: string;
  medium: string;
  campaign: string;
  content?: string;
}): string;
