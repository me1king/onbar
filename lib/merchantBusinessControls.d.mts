export function parseBusinessStockTransfer(body: unknown): {
  sourceApplicationId: string;
  destinationApplicationId: string;
  productId: number;
  quantity: number;
} | null;
export function parseBusinessControlRequest(body: unknown): {
  controlType: 'shared_price' | 'stock_target';
  productId: number;
  value: number;
} | null;
export function parseBusinessControlDecision(body: unknown): {
  requestId: string;
  decision: 'approve' | 'reject';
} | null;
