# Telecontact Connect

1. Supabase > SQL Editor: run `supabase/schema.sql` once.
2. Vercel environment variables: WHATSAPP_TOKEN, APP_SECRET, VERIFY_TOKEN, PHONE_NUMBER_ID,
   ALLOWED_NUMBERS (empty = the bot answers nobody), TEST_COMPANY (optional).
   Supabase adds SUPABASE_SERVICE_ROLE_KEY and the Supabase URL itself.
3. Webhook URL: https://<production-domain>/api/webhook

## CRM
Run `supabase/crm.sql` once, set CRM_EMAILS (comma-separated team emails), create each user in
Supabase > Authentication > Users. The CRM is at the root of the site.
