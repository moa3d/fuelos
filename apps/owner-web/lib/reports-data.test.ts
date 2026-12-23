import assert from "node:assert/strict";
import { test } from "node:test";
import { pnlFromTotals, type LedgerAccountRow } from "./reports-data.ts";

test("pnlFromTotals: revenue, COGS, other expense with demo numbers", () => {
  const accounts: LedgerAccountRow[] = [
    { code: "4000", type: "revenue", debit: "0", credit: "50000.00" },
    { code: "5000", type: "expense", debit: "30000.00", credit: "0" },
    { code: "5100", type: "expense", debit: "5000.00", credit: "0" },
  ];
  const pnl = pnlFromTotals(accounts);
  assert.equal(pnl.revenueCents, 5000000n);       // 50 000 × 100
  assert.equal(pnl.otherRevenueCents, 0n);
  assert.equal(pnl.cogsCents, 3000000n);           // 30 000 × 100
  assert.equal(pnl.grossProfitCents, 2000000n);    // 50 000 − 30 000
  assert.equal(pnl.opexCents, 500000n);            // 5 000 × 100
  assert.equal(pnl.netProfitCents, 1500000n);      // 20 000 − 5 000
});

test("pnlFromTotals: empty accounts → all zeros", () => {
  const pnl = pnlFromTotals([]);
  assert.equal(pnl.revenueCents, 0n);
  assert.equal(pnl.otherRevenueCents, 0n);
  assert.equal(pnl.cogsCents, 0n);
  assert.equal(pnl.grossProfitCents, 0n);
  assert.equal(pnl.opexCents, 0n);
  assert.equal(pnl.netProfitCents, 0n);
});

test("pnlFromTotals: other revenue (non-4000) is counted separately", () => {
  const accounts: LedgerAccountRow[] = [
    { code: "4000", type: "revenue", debit: "0", credit: "10000.00" },
    { code: "4100", type: "revenue", debit: "0", credit: "2000.00" },
    { code: "5000", type: "expense", debit: "6000.00", credit: "0" },
  ];
  const pnl = pnlFromTotals(accounts);
  assert.equal(pnl.revenueCents, 1000000n);        // 10 000 × 100
  assert.equal(pnl.otherRevenueCents, 200000n);    // 2 000 × 100
  assert.equal(pnl.cogsCents, 600000n);            // 6 000 × 100
  assert.equal(pnl.grossProfitCents, 400000n);     // 10 000 − 6 000
  assert.equal(pnl.netProfitCents, 600000n);       // 4 000 + 2 000 = 6 000
});
