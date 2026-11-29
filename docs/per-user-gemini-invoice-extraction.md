# Per-user Gemini invoice extraction

## Runtime secrets

Set the following in **Supabase Dashboard → Edge Functions → Secrets**:

- `GEMINI_API_KEY`: Google Gemini API key. Never expose it as a `VITE_*` variable.
- Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions at runtime.

Set the following in the backend hosting environment (for example Vercel):

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

The backend uses the service key only for server-to-server calls to the Edge Function. It must never be included in browser bundles or API responses.

## Quota policy

Each auth user receives a separate monthly quota row. The initial default is 20 extractions per calendar month. Trusted administrators may change `user_ai_quotas.monthly_limit` for an individual user. Credits are reserved atomically, consumed only after invoice and item records are saved, and released after a failed extraction. A SHA-256 fingerprint prevents repeat charging for the same file.

## Deployment

The migration files are in `supabase/migrations`. The Edge Function is in `supabase/functions/invoice-extract/index.ts` and is deployed with JWT verification handled inside the function so it can validate either a user's access token or a trusted backend service-key request. Browser requests are verified with `auth.getUser()`; the backend worker path accepts the service key only in server-to-server requests.

## Quality and review behavior

Gemini 2.5 Flash runs first. If confidence is below 0.85, a field/item is uncertain, or arithmetic audit flags a mismatch, Gemini 2.5 Pro is used for a focused second pass. Remaining uncertain fields are returned with confidence scores and audit notes and the invoice remains in `تحتاج مراجعة`.
