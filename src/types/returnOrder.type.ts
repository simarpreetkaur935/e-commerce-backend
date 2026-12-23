export const RETURN_ORDER_ACTIONS = [
  "REQUEST",
  "APPROVE",
  "REJECT",
  "RESTOCK",
  "CANCEL",
] as const;

export type ReturnOrderAction =
  (typeof RETURN_ORDER_ACTIONS)[number];

export type ReturnOrderInput =
  | {
      action: "REQUEST";
      reason: string;
      description?: string;
      images?: string[];
      quantity: number;
    }
  | {
      action: "APPROVE";
    }
  | {
      action: "REJECT";
      rejectionReason: string;
    }
  | {
      action: "RESTOCK";
    }
  | {
      action: "CANCEL";
    };