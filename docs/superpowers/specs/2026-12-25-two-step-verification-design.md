# Two-step verification (TOTP) for office and platform accounts

Approved by the owner on 2026-12-25.

**Why:** the platform admin account reaches every station, and owner accounts reach money. A leaked password alone must not be enough.

**Who**
- Platform staff (admin app): mandatory.
- Owner and accountant (owner app): optional, turned on in Settings. Once on, it is required for that account.
- Attendant and shift manager: unchanged, the device PIN stays. Not offered to a user whose only office role is shift manager, because the PIN session on the station device has no second step.
- Customers: unchanged.

**Non-goals:** SMS or email codes, recovery codes, "trust this device", passkeys.

## Approaches
1. **Supabase Auth MFA, TOTP, enforced in the database (chosen):** free, works offline on the phone, nothing secret stored by us.
2. SMS: paid, unreliable delivery in Syria. Rejected.
3. Email codes: no email sender yet, and the mailbox is often behind the same password. Rejected.
4. A check in the apps only: bypassed by calling the API directly. Rejected.

## Server (Cowork builds this; the apps only consume it)

- `mfa_satisfied()`: true when the token is `aal2`, or when the user has no verified factor. It is part of `has_station_role` (owner and accountant memberships only), `is_platform_staff`, `is_platform_admin` and `has_access_grant`, so every policy and RPC follows.
- **Consequence:** with a verified factor and an `aal1` session, the user reads **nothing**: `station_members` returns no rows, so `officeAccess()` would say "none". Always check the assurance level first.
- `admin_station_mfa(p_station)` → `user_id, display_name, role, mfa_enabled` for owners and accountants. Platform admin only.
- Edge Function `reset-member-mfa` (JWT required), POST `{ station_id, user_id, reason }` → `{ removed: number }`. Platform admin only; the target must be an owner or accountant of that station and never platform staff; the reason is required; written to the audit log. Errors: `FUELOS_PERMISSION_DENIED` 403, `FUELOS_BAD_REQUEST` 400, `FUELOS_REASON_REQUIRED` 400, `FUELOS_NOT_FOUND` 404.
- Last step, only after the admin's phone is linked and tested: platform staff need `aal2` always.

## Shared flow (both apps)

After any sign-in (password, email code, invite link, recovery link) and on every app start with a saved session:
1. `auth.mfa.getAuthenticatorAssuranceLevel()`.
2. `currentLevel aal1` and `nextLevel aal2` → code screen. Nothing else loads first.
3. Otherwise continue to the existing access check.

**Code screen:** one field for 6 digits, `inputMode="numeric"`, `autoComplete="one-time-code"`, LTR, accepts Arabic digits and pasted spaces, submits by itself at 6 digits, one request at a time. With several linked phones, try the code against each verified factor through `challengeAndVerify`. Messages: wrong or expired code («الرمز غير صحيح أو انتهت مدته. اكتب الرمز الظاهر الآن في التطبيق، وتأكد أن وقت هاتفك مضبوط تلقائياً»); too many attempts; no connection. Links: «تسجيل الخروج» and «لا أستطيع الوصول إلى هاتفي» (owner app: contact FuelOS support; admin app: recover through Supabase).

**Linking a phone:** `mfa.enroll({ factorType: "totp", issuer: "FuelOS", friendlyName })` → QR and the key in text with a copy button → code → verify. Friendly names must be unique («هاتفي الأساسي», «هاتف احتياطي»). Remove unfinished (unverified) factors before enrolling again, or enrolment fails. Never log, store or send the QR, key or code anywhere: not to Sentry, PostHog, URLs or browser storage. Mask this screen in any session recording.

Verifying a first factor signs out the user's other sessions; say so before starting.

**Session:** a verified session stays `aal2` when its token refreshes, so the code is asked only at a new sign-in.

## Admin app
- No verified factor → the linking screen, before any admin page. It cannot be skipped.
- `/security`: linked phones, add a backup phone, remove one. The last phone cannot be removed.
- Station page: owners and accountants with «مفعّل / غير مفعّل», and «إعادة ضبط التحقق بخطوتين» with a required reason and a confirmation that says to check the person's identity first (call the number on record).

## Owner app
- Settings → «الأمان», for owners and accountants only: status, turn on, add a backup phone (recommended right after turning on), remove a phone, turn off. Turning off needs an `aal2` session and a confirmation.
- Password reset: with a verified factor, Supabase refuses the new password in an `aal1` session. Show the code screen first, then the new password.

## Tests at least
Level check runs before the access check; saved `aal1` session with a factor → code screen, not "account not linked"; admin without a factor cannot reach any page, including by direct URL; wrong code, then right code; Arabic digits; double submit; two factors; abandoned enrolment then a new one; last admin factor cannot be removed; password recovery with a factor; shift manager sees no option; no secret in Sentry breadcrumbs or logs; network failure never lets anyone through.

## Release order
1. Server part, except the last step. Nobody has a factor, so nothing changes for anyone.
2. Apps to preview, tested, merged.
3. The admin links a phone and a backup phone.
4. Server: platform staff need `aal2`. Then confirm that a password-only admin session is refused.
