# Customer Home Redesign and Bottom Bar: Design

Date: 2026-12-16 · Status: approved by the product owner ("موافق") · Author: Cowork · Builder: Claude Code
Mockup: `docs/superpowers/specs/2026-12-16-customer-home-redesign.png` (left: account page, right: home)

## Intent

The product owner finds the customer app's home screen too plain. Each station is a long full-width card, so a driver
sees about one and a half stations before scrolling. He wants each station shown as a square tile, two per row, and a
modern bottom bar. The app's purpose stays the same: help drivers find a cheap, open, nearby station and use the app daily.

## Decisions made by the product owner

1. **Station tiles, option «أ»:** square tiles in a two-column grid, each showing all fuel prices in small rows
   (chosen over one big price per tile).
2. **Remove «خروج» and «تسجيل الدخول» from the top of the home page.**
3. **Bottom bar, option 2:** full-width bar fixed to the bottom; the active tab gets a soft pill behind its icon; the
   card tab is a raised green circle in the middle.
4. **Five tabs instead of six:** الرئيسية · فواتيري · بطاقتي (raised centre) · المكافآت · حسابي.
   «الشكاوى» and «سياراتي» leave the bar and move into a new «حسابي» page together with «تسجيل الخروج».
5. **Guests** (not signed in) also see the bar. Tapping فواتيري, بطاقتي, المكافآت or حسابي takes them to `/login`
   (the login page already has sign-in and new-account tabs).

## Goals

- At least four stations visible on a 390×844 phone above the fold (header, ad and filters unchanged).
- Each tile: open/closed badge, name, distance (when known) plus a short crowd word, and one row per fuel:
  colour mark, short fuel label, price; «قليل» after a limited price, «نفد» instead of an unavailable price,
  «—» when no price is published. A small «عرض» corner ribbon when the station has a live offer.
  Closed stations look muted. The whole tile opens the station page.
- One section line above the grid: «المحطات» and «الأسعار بـ ل.س لكل لتر» (currency label from `currencyLabel`).
- New `/account` page: avatar initial, name, email, rows «سياراتي» → `/vehicles`, «الشكاوى» → `/complaints`,
  and a red «تسجيل الخروج» row.
- On `/vehicles`, `/complaints` and `/account` the «حسابي» tab is the active one.

## Non-goals

- No database or Edge Function change (Cowork owns `supabase/`; nothing there changes).
- No change to the header's greeting, city, map link, «الأقرب إليّ», ad banner or filters.
- No station photos or logos (stations have no image column; that would be a separate feature).
- No redirect back to the tapped tab after login (login returns where it does today).
- No change to the station page, rewards page or other private pages beyond the bottom bar.

## Anti-goals

- A guest loses the way to log in (so: the bar is always visible and its private tabs lead to `/login`).
- A signed-in customer loses the way to log out (so: «تسجيل الخروج» on `/account`).
- Prices become unreadable on a 360 px phone (so: tiles keep prices at 15 px bold; long names truncate, prices never).
- The bar hides the last row of tiles (so: bottom padding on pages that show the bar).

## Approaches considered

Tiles: (أ) all prices in small rows, chosen; (ب) one big price for the selected fuel with a «الأرخص» highlight, not
chosen. Bottom bar: floating light bar, full-width modern bar (chosen), floating dark bar with an expanding active tab.
Build: one sensible way, a presentational `StationTile` beside the existing `StationCard`, pure rules in
`lib/*-rules.ts` with `node --test`, and a rewritten `BottomNav`.

## Left to the builder

Exact spacing, icon drawing for the new «حسابي» (user) icon, skeleton shape for the grid, and whether `StationCard`
is deleted once unused. Fuel colours: بنزين 90 `#10B981`, بنزين 95 `#0284C7`, ديزل `#15394F`, any other fuel `#94A3B8`.

## Calls made by Cowork (not discussed with the product owner)

- Guests tapping «حسابي» go straight to `/login` instead of an account page with a login button (one tap fewer;
  same outcome).
- The bar also appears for guests on the station page and ads page, where it now shows only when signed in.
- Tile crowd words: medium «زحمة متوسطة», high «زحمة شديدة».
- The freshness line («آخر تحديث …») and «الاتجاهات» link leave the home tiles; both remain on the station page.
