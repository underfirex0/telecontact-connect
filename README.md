# Telecontact Connect

WhatsApp lead qualification and follow-up for Telecontact.ma, operated by EDICOM.

## Parts
- `api/webhook.js` - the WhatsApp assistant (approved French journey in `lib/flow.js`)
- `api/go.js` - the listing button, `/w/<company code>`, creates a 48 h reference
- `api/crm.js` + `public/` - the team's workspace
- `lib/workflow.js` - which action is allowed at each step (consent rules live here)
- `supabase/schema.sql` then `supabase/v2.sql` - database

## Vercel environment variables
VERIFY_TOKEN, APP_SECRET, WHATSAPP_TOKEN, PHONE_NUMBER_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
ALLOWED_NUMBERS (testers, comma-separated; `*` = everybody, only after legal clearance),
CRM_EMAILS (who can sign in), CRM_ADMINS (optional: who can import, change settings and erase),
TEST_COMPANY (optional: company used when a message has no reference),
WA_NUMBER (optional: the WhatsApp number of the button, default 212664385694).

## Not built yet
Arabic, automatic sending to subscribers (needs a Meta-approved template), billing.
