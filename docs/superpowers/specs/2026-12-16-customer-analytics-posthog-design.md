# Customer App Analytics with PostHog: Design (short)

Date: 2026-12-16 · Status: approved by the product owner ("same as your call") · Author: Cowork · Builder: Claude Code

## Intent

The owner has no idea how drivers use the customer app: how many open it, what they look at, where they stop, and
whether they come back. The app's goal is daily use that saves drivers money, so he wants to measure exactly that.

## Decisions

- **Customer app only** (`apps/customer`). Owner, worker and admin apps are not tracked (few known users, financial data).
- **PostHog Cloud EU**, free tier (1M events and 5K session recordings per month at the time of writing).
- Traffic goes through a same-origin proxy (`/ingest`) so ad blockers do not drop most events.
- Automatic page views (including client-side navigation) and autocapture of clicks.
- Named events for the moments that matter (list in the plan): opening a station, «الاتجاهات», «الأقرب إليّ», fuel
  filter, showing the card, opening rewards, sending a complaint, finishing sign-up, saving the name.
- **Session replay on**, with every input masked and the QR card, its code, the email and the name never recorded
  (`ph-no-capture`).
- A signed-in customer is identified by his internal user id only: no name, email or phone is sent. Logout resets.
- Person profiles only for identified users; guests stay anonymous.
- Analytics is off when the key is missing (local dev, tests).

## Non-goals

- No tracking in the other three apps, no cookie banner (no advertising cookies, no third-party sharing), no A/B tests
  or feature flags yet, no database change.

## After it ships

Cowork builds the PostHog dashboard (daily customers, return after 7 days, path from home to «الاتجاهات») through the
PostHog connector once the owner connects it, and reads the numbers for him on request.
