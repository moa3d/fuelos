# «كل محطاتي»: all stations at a glance (owner app)

Approved by the owner on 2026-12-25.

**Why:** the office app shows one station at a time. Someone with several stations must open each one to know the total or to see where a problem is.
**Goals:** one page with totals and one row per station; one tap opens that station.
**Non-goals:** editing anything here, comparing charts, export, organisation-level roles.

## Approaches

1. **One server function (chosen):** one request, the same math as the station pages, permissions checked in one place.
2. The app calls the dashboard functions once per station: many requests on weak networks. Rejected.

## Database (live: migration 20261225011016_my_stations_overview)

`my_stations_overview(p_period 'today'|'yesterday'|'week'|'month')` → one row per active station where the caller is owner, accountant or shift manager:
`station_id, station_name, city, station_status, currency_code, my_role, sales_on, inventory_on, period_from, period_to, sold_liters, sold_amount, fills, shifts, open_shifts, pending_approvals, low_tanks`.

- `sold_*` equals the sum of the station's «مبيعات العمال» card: meters for closed pump legs, recorded fills for open ones.
- `open_shifts`, `pending_approvals` and `low_tanks` are as of now, whatever the period.
- With a section off, its numbers are **null**, not 0. Never show null as 0.
- An attendant gets no rows. Money and liters are `numeric`: no float sums.

## Page `/stations`

- Menu item «كل محطاتي» at the top, only when the user has more than one office membership. With one station, `/stations` redirects to the dashboard.
- Period tabs like the dashboard; «اليوم» by default.
- Totals on top: liters and sales. One total per currency; never add different currencies. If a station's sales section is off, say «المجموع لا يشمل محطة …».
- One row per station: name and city, liters, sales, open shifts, alerts («خزان منخفض», «N موافقات»). Stations with alerts first, then by sales. Badge when the station is not active. On a phone: cards, no sideways scrolling.
- Two stations can have the same name: always show the city, or a short id when it is missing.
- Tapping a station switches to it (`switchStation`) and opens its dashboard. The page itself ignores the sidebar's current station and that station's section gates.
- Refresh button and refresh on focus with the same 30 s rule as the dashboard. Loading, error with retry, and empty states. A slow older period must not replace a newer one.

## Checked before release

As the demo owner: both stations returned; amounts equal `dashboard_summary` (meter + open fills); an unknown period is refused; an attendant gets nothing; an anonymous caller is refused. 6 ms for two stations.
