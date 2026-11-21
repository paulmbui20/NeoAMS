import * as s from "superstruct";
import { text } from "./common";

export const VerifyReceipt = s.object({
  token: text(1, 160),
});

export type VerifyReceiptInput = s.Infer<typeof VerifyReceipt>;
