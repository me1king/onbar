export function summarizeComplaintPatterns(input: {
  customerReports: Array<{ order_id: number | string | null }> | null;
  riderLinkedReports: Array<{ order_id: number | string | null }> | null;
  customerComplete?: boolean;
  riderComplete?: boolean;
}): {
  customer: {
    reportCount: number | null;
    orderCount: number | null;
    coverage: 'complete' | 'partial' | 'unavailable';
    repeatFlag: boolean | null;
  };
  riderLinkedOrders: {
    reportCount: number | null;
    orderCount: number | null;
    coverage: 'complete' | 'partial' | 'unavailable';
    repeatFlag: boolean | null;
  };
  windowDays: number;
  interpretation: string;
};
