export function summarizeComplaintPatterns({
  customerReports,
  riderLinkedReports,
  customerComplete = true,
  riderComplete = true
}) {
  const summarize = (reports, complete) => {
    if (!Array.isArray(reports)) {
      return {
        reportCount: null,
        orderCount: null,
        coverage: 'unavailable',
        repeatFlag: null
      };
    }

    const orderCount = new Set(reports.map(report => report.order_id).filter(value => value !== null && value !== undefined)).size;
    return {
      reportCount: reports.length,
      orderCount,
      coverage: complete ? 'complete' : 'partial',
      repeatFlag: orderCount >= 2 ? true : complete ? false : null
    };
  };

  return {
    customer: summarize(customerReports, customerComplete),
    riderLinkedOrders: summarize(riderLinkedReports, riderComplete),
    windowDays: 90,
    interpretation: 'Descriptive counts of recorded complaints only; they do not establish fault, fraud, or grounds for a penalty.'
  };
}
