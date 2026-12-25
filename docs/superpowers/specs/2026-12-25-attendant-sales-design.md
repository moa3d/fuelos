# Attendant sales: «تعبئاتي» (worker) and «مبيعات العمال» (owner)

Approved by the owner on 2026-12-25.

**Why:** the station owner wants to know who sold how many liters; the attendant wants to see every fill he recorded.
Every fill is already stored against the attendant's shift. Only the views are missing, so past fills appear too.

**Goals:** count, liters and amount per attendant; every fill as a row that opens its invoice.
**Non-goals:** changing how sales are recorded, new invoice numbers, export, ranking or bonuses.

## Approaches

1. **Server functions (chosen):** totals are summed in Postgres. Correct for any number of fills, and small responses.
2. Summing in the browser: row limits give silently wrong totals. Rejected.
3. A stored totals table: fast, but can drift from the sales. Not needed at this size. Rejected.

## Database (live: migration 20261224233713_attendant_sales)

Money and liters are `numeric`: treat them as strings/cents, never sum floats.

- `station_attendant_totals(p_station, p_from, p_to)` → rows: `attendant_id, display_name, is_active, shifts, open_shifts, fills, sold_liters, sold_amount, unrecorded_liters`, highest liters first. Owner, accountant, shift manager.
- `attendant_fills(p_station, p_attendant, p_from, p_to, p_before_at, p_before_id, p_limit=50)` → rows: `sale_id, filled_at, received_at, pump_number, product_name, liters, unit_price, amount, payment_method, status, invoice_number, company_name, customer_name`, newest first. Same roles.
- `my_fills(p_station, p_period 'today'|'30days', p_before_at, p_before_id, p_limit=50)` → `{from, totals: {fills, liters, amount} | null, rows: [...]}`. Only the caller's own fills. `totals` is null on later pages.
- Next page: pass `filled_at` and `sale_id` of the last row. Fewer rows than the limit means the end (max 100).
- Errors: `FUELOS_PERMISSION_DENIED`, `FUELOS_FEATURE_DISABLED` (sales off), `FUELOS_BAD_REQUEST`.

Rules:
- A shift belongs to one attendant, so its meter liters are his. The period is the shift's opening time, as on the dashboard.
- `sold_*` = meter for closed pump legs, recorded fills for a leg still open.
- `unrecorded_liters` = meter minus recorded fills, closed legs only. Positive: sold but not recorded. Negative: more recorded than the meter shows.
- Voided fills are listed (`status = voided`) but not counted. `pending_approval` is counted.
- `invoice_number` is null for an ordinary cash fill (linked customers and company fills only).
- In `my_fills` the period is the fill's own time, in the station's time zone.

## Worker app: «تعبئاتي» (`/shift/fills`)

- Opened from the existing line «سجّلت N عمليات في هذه المناوبة» on the shift screen (make the row a clear link, at least 44 px high) and from the shift-done screen.
- Tabs: **هذه المناوبة** (default) | **اليوم** | **آخر 30 يوماً**. Summary on top: fills, liters, amount.
- «هذه المناوبة» comes from the outbox (`salesOfShift`), works offline, and shows each row as «أُرسلت», «تنتظر الإنترنت» or «مرفوضة». It must never wait for the network. Refused rows are shown but not counted.
- The other two tabs come from `my_fills`. Offline: say that they need internet, keep the first tab usable. If fills are still waiting on the device, say «N تعبئات لم تُرسل بعد وغير محسوبة هنا».
- A row opens the fill: time, pump, fuel, liters, price, amount, method, company, invoice number when there is one, status. Read-only.
- No «expected cash» figure on this screen.

## Owner app: «مبيعات العمال» (dashboard)

- A card on the dashboard that follows the selected period (use exactly the from/to the dashboard already uses). Columns: العامل، التعبئات، اللترات، غير مسجّل، المبلغ. On a phone: stacked rows, no sideways scrolling.
- Badge «مناوبة مفتوحة» when `open_shifts > 0`, with the note that unrecorded liters appear after closing. Badge «غير نشط» when `is_active` is false.
- `unrecorded_liters`: 0 → «0»; positive → warning colour; negative → «مسجّل أكثر من العداد بـ N». Never call it theft; one short explanation line under the card.
- A name opens that attendant's fills in a side panel or dialog, with «تحميل المزيد».
- The card loads on its own: if it fails, the rest of the dashboard stays, with a retry in the card. Hidden behind the existing locked state when sales are off.
- Empty: «لا توجد مناوبات في هذه الفترة».

## Checked before release

As the demo owner over 400 days: the attendants' amounts and liters add up to `dashboard_summary` (meter + open fills) exactly; the fill lists add up to the counts; paging neither skips nor repeats; an attendant is refused on the owner functions, and an anonymous caller everywhere.
