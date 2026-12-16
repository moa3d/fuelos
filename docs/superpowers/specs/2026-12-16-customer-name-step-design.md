# Customer Name Step: Design (short)

Date: 2026-12-16 · Status: approved by the product owner (name is mandatory) · Author: Cowork · Builder: Claude Code

## Intent

Sign-up asks only for email and password, so `customers.full_name` stays empty (7 of 9 customers today). The home
greeting shows only «مرحباً», «حسابي» shows «زبون», and the worker sees «زبون» when he scans the card or redeems a
reward. The owner wants every customer to have a name so stations recognise who they serve.

## Decisions

- **Mandatory.** A signed-in customer without a name cannot use the app until he types one.
- One screen «ما اسمك؟» with one field and «متابعة». It appears right after sign-up / sign-in when the name is empty,
  and once for existing customers without a name the next time they open the home page or any private page.
- The name can be changed later from «حسابي» (tap the name), on the same screen titled «تعديل الاسم».
- Validation: trimmed, inner spaces collapsed, 2 to 40 characters. Messages: empty «اكتب اسمك», too short
  «الاسم قصير جداً», too long «الاسم طويل جداً (40 حرفاً كحد أقصى)».
- The worker keeps seeing only the first name (`lookup_customer_for_sale` already does this).

## Non-goals

- No database change: the `customer_self` policy already lets a customer update his own `full_name`.
- No phone number, no surname field, no name on the sign-up form itself.
- Guests (not signed in) are never asked.

## Approaches

(1) A name field on the sign-up form: misses existing customers and the email-confirmation path, rejected.
(2) A separate «ما اسمك؟» screen that any signed-in page sends a nameless customer to, chosen: one place covers new
sign-ups, email confirmation and existing customers.

## Calls made by Cowork

- The screen lives at `/name`, outside the `(private)` group (no bottom bar, no redirect loop).
- After saving it goes to `next` when it is a safe internal path, otherwise to `/`.
