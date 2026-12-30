export interface SplitPaymentJourneyEvent {
  event_name: string;
  anonymous_id: string | null;
  payload: Record<string, unknown> | null;
}

export interface SplitPaymentSessionJourney {
  linkOpens: number;
  shareActions: number;
  attemptedVisitors: number;
  productBrowsers: number;
  failedStarts: number;
  invites: SplitPaymentInviteJourney[];
}

export interface SplitPaymentInviteJourney {
  inviteId: string;
  recipientLabel: string;
  linkOpens: number;
  shareActions: number;
  attemptedVisitors: number;
  productBrowsers: number;
  failedStarts: number;
  pagesViewed: string[];
}

export function summarizeSplitPaymentJourney(events: SplitPaymentJourneyEvent[]): {
  metrics: {
    linkOpens: number;
    linkShares: number;
    paymentAttemptVisitors: number;
    paymentAttemptEvents: number;
    openersWithoutAttempt: number;
    openToAttemptRate: number | null;
    productBrowsingVisitors: number;
    productBrowseRate: number | null;
    failedStartEvents: number;
  };
  bySession: Record<string, SplitPaymentSessionJourney>;
};
