# TH-Mapping v8
Deploy this directory as a Vercel project (Other framework). Node serverless functions are in api/. Public pages: home, tuning, vehicle finder, dealers. Dealer portal requires login. Set SUPABASE_URL and SUPABASE_ANON_KEY. Create users in Supabase and set app_metadata.dealer_approved=true using trusted admin API; never use user_metadata for approval. Enable new user signups for dealer applications. Tokens are held in memory; refresh requires login. Server independently checks approval for matching requests. No file bytes are transmitted or stored yet, only SHA-256 fingerprints. No calibration library or instant delivery is configured.
Registration lookup: set VEHICLE_LOOKUP_URL and VEHICLE_LOOKUP_KEY to a licensed provider adapter accepting POST {registration} and returning flat {make,model,fuel,transmission,engine,bhp}. The adapter must normalize provider-specific fields. UK DVLA basic vehicle enquiry alone does not supply all these fields. No provider credentials included. Add rate limiting before public launch. Manual catalogue is illustrative and needs validated fitment data; BHP is mechanical horsepower, not PS. No payments, dealer applications or persistent orders yet.

V3: Dealer applications use Supabase Auth signup with business details in user_metadata. Enable email confirmation and configure CAPTCHA/rate limits before public launch. Approve only through trusted admin tooling by setting app_metadata.dealer_approved=true; never use user_metadata for authorization. Add licensed catalogue rows to catalogue.json as arrays [make,model,fuel,transmission,engine,bhp] (all strings). Starter entries are illustrative and require verification. Performance comparison currently includes example Golf Mk5 GTI peak power targets only, not dyno curves. Other vehicles show no tuning data. Registration adapter remains pending provider credentials and response mapping.

## Email verification
Deploy the updated site. In Supabase Authentication > URL Configuration, set Site URL to the production website origin (no trailing slash). Enable email confirmations in the email provider settings. Under Authentication > Email Templates > Confirm signup, paste the contents of supabase-confirm-email.html. The template uses SiteURL and TokenHash; the branded page verifies the token through the server API after a deliberate button click, avoiding automatic consumption by simple email link scanners. Existing SUPABASE_URL and SUPABASE_ANON_KEY environment variables are required. Email verification does not approve a dealer. Test with a new account, expired link, repeated link and unapproved dealer login before production use. Configure custom SMTP for production delivery.

## V5 performance catalogue
`performance.json` matches all six selector fields exactly and stores separate stage peak BHP/Nm estimates. All included targets are illustrative and unverified; review factory specifications and replace with validated data before commercial use. Missing stages are intentionally unavailable. `catalogue.json` extends the selector; no live external tuning provider is connected. Graphs compare peak values, not RPM curves.

V6: Compact responsive RPM-style power and torque charts. Generic illustrative curve shapes are scaled to existing estimated peaks; these are not measured or vehicle-specific RPM data.

V7: Combined dual-axis dyno-style graph with four series. Curves remain illustrative, not measured.

V8: Signup reports safe Supabase error categories and logs status/code only. Check Authentication logs for detailed SMTP or database failures. Enable new user signups and email provider; configure custom SMTP for external recipients. Redeploy after changing environment variables.

## V9 administrator portal
Add SUPABASE_SERVICE_ROLE_KEY (legacy service_role JWT) to Vercel server environment only, never browser code. Redeploy. Create an administrator in Supabase Authentication > Users, confirm their email, then run the following in SQL Editor, replacing the email with the actual administrator email:

```sql
update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb where email = 'YOUR_ADMIN_EMAIL';
```

Visit /admin.html and sign in. Existing and new applicants with business signup metadata appear automatically. Approval requires confirmed email; decline revokes dealer access on subsequent server checks. No decision emails are sent. The portal uses live Auth user metadata, not a separate applications table. Test with an administrator, ordinary dealer, unverified applicant, approval and revocation before launch. Keep email confirmation enabled and resolve SMTP first. Admin tokens are memory-only; refresh requires login.

V10: Dealer request dashboard redesign with drag/drop, file type, controller, reading tool and master/slave options. Existing dealer authorization retained. File requests remain compatibility checks only: no file storage, order history, credits, or calibration delivery. TCU requests route to custom compatibility check, not automatic tuning. No terms document supplied; checkbox confirms submission authority instead. Transmission remains in the vehicle selector.

## V11 setup (required)
Run `v11.sql` in Supabase SQL Editor. Keep existing admin role and environment variables. Add `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SITE_URL` (HTTPS deployed origin, no trailing slash). In Stripe create webhook endpoint `https://YOUR-SITE/api/stripe-webhook` for `checkout.session.completed`. Start with test keys and test webhook signing secret. Confirm raw webhook body reaches the function unchanged. Credits are £12.50 net + £2.50 VAT, charged £15 each; only use VAT charging if appropriately registered. No discounts. Stage 1 10, Stage 2 15. Other services not priced. Stripe refunds/chargebacks require manual reconciliation; VAT invoices not implemented. Private storage uploads use signed URLs; abandoned uploads need periodic cleanup. Admin can download originals and upload manually validated results. No automated calibration generation. Test login, payment, replay, concurrent debit, upload, rejection, deletion and access isolation before production. Existing admin approval/revoke controls remain. Histories show latest 200 entries; account deletion retains financial/order records. No live integration tests performed.

## V12 visual refresh
All website pages share sleek.css and sleek.js. Custom dropdowns preserve native select values and form validation. Signup now captures first and second names and preserves the combined name for existing admin records. No new SQL migration or environment variables are required beyond V11. Existing payment and file service integrations are unchanged and still require live testing. Automated remapping is not enabled. 

## V13 upgrade
Run v11.sql only on a fresh installation, then run v13.sql (existing V11/V12 installations run only v13.sql). The migration preserves credit values and enables quarter-credit increments. Deploy all files together. Upload and Configure are separate pages; draft and access token are tab-session scoped. Stage 3 requests are zero-credit quotation requests, not priced orders; agree pricing manually. Restricted options and unpriced options are enquiry-only. Paid selectable extras cost 0.25 credits, included options cost zero. Economy replaces Stage 1 and hides performance estimates. Abandoned uploads are not automatically removed. Live integration testing required.

## V14 payment confirmation
Checkout returns to purchase-success.html with the Stripe session ID. The authenticated server retrieves the session and checks owner, currency, amount and paid status before allocating through the same idempotent credit_change RPC as the webhook. Enable checkout.session.completed and checkout.session.async_payment_succeeded in Stripe. Existing paid sessions can be recovered by visiting /purchase-success.html?session_id=cs_... while signed in as the purchasing dealer. Never manually add credits before checking the ledger reference stripe:<session ID>. No new SQL required if v11 and v13 migrations are applied. Live integration testing required.

V15: Run v15.sql after v11.sql and v13.sql. File Requests page and oldest-first admin queue; return notes stored with completed orders. Stage 3 remains quotation-only.

## V16
Separate admin dashboard, Users, File Requests and read-only Price Settings pages. Admin session persists within the browser tab. Pending queue and dealer file history poll every 10 seconds while visible; queue refresh preserves existing upload inputs and notes. No new database migration. Pricing remains fixed in existing server/database logic. Live integration testing required.

## V17
Run v17.sql after prior migrations. Upload selector uses a starter fitment catalogue, not an exhaustive or verified ECU database. Other/not listed allows manual entry. ECU checks reject obvious non-binaries and possible family mismatches; all accepted files require manual verification. No checksum or calibration verification is claimed. Support reopens returned orders without charging again; revised files use separate storage paths. Existing polling remains 10 seconds. Public vehicle finder retains its previous selector. Live testing required.

## V18 vehicle catalogue
Both public and dealer selectors use fitments.json. 235 starter rows, 32 brands with engine entries; other brands and missing variants can be entered manually. Newly curated rows are unverified examples, not licensed fitment data. Unknown ECU and engine codes are deliberately blank; confirm using the reading tool. Existing performance estimates are shown only on matching configurations. No SQL migration required beyond V17. Replace fitments.json with licensed data for complete coverage.

## V19
Both selectors request /api/catalogue, which fetches the public GitHub all.json dataset at runtime, caches transformed rows and falls back to the previous local catalogue on failure. Source: https://github.com/gor3a/vehicle-makes-models (ODbL 1.0 data; underlying source Autoevolution). Review upstream attribution, commercial reuse and share-alike requirements before production. No GitHub API key needed. Upstream access and payload size must be tested on Vercel. Engine codes and tuning figures are not inferred. ECU dropdown removed; private uploaded BIN is scanned server-side for textual family markers, and unknown/ambiguous files require engineer review. This is not definitive binary identification. No new SQL required.

## V20 upload feedback
Selecting a BIN immediately uploads to private storage and runs server-side ECU inspection. The result appears below the dropzone; Continue reuses the uploaded order. Unknown signatures require engineer review. Failed checks can be retried. Abandoned uploads may remain in private storage; configure a cleanup policy for unsubmitted drafts. No schema or environment changes.

## V21 — Decline requests
Run `v21.sql` in Supabase SQL Editor before deploying V21 (requires earlier migrations). Admin File Requests now includes a decline/refund button, including Stage 3 and reopened requests. Reopened requests refund the original charge once, even if a file was previously returned. Refunds are wallet credits, not Stripe cash refunds. The database locks the order and uses the existing unique refund ledger reference. Dealer file details show the decline/refund. Test on staging before production.

## V22 update
Run v22.sql after previous migrations (including v21.sql). Decline/refund is blocked after any recorded return or revision. New return messages store their attachment path; older history can only recover the latest returned file. Chat places dealer messages right and TH-Mapping messages left on both views. Signed downloads are restricted to the order's stored attachments. ECU detection adds VAG part-number heuristics and UTF-16 scanning; matches are provisional and not a verified fingerprint database. Test with real BIN files and a staging Supabase project before production.

## V23
ECU match green, unknown orange; pending yellow, declined red. Dealer uploads accept extensionless ECU files and retain server-side binary checks. Tested supplied MED9.1 sample locally; no sample included. No new SQL.

## V24
Expanded ECU analysis below upload, server-side. Size-only hints are not identification; based on the approach in the supplied DaVinci analyzer HTML. Generic hashes are file fingerprints, not ECU-specific checksum validation. No SQL changes.

## V25
Simplified upload results to file size, matched markers and software identifiers. Marker-only matches are green and saved as marker results, not confirmed ECU families. Size-only hints never count as success. No SQL migration required.

## V26 — Returned filenames
Returned attachments use `Brand, Model - Stage N.bin` in chat and in the Supabase signed download URL. Existing returns and revisions use the same naming rule; storage paths are unchanged. No migration or new environment variables.

## V27
Run v27.sql after v22.sql before deployment. Dealer support attachments and admin text-only messages use private storage and the existing order history. Admin queue remains pending-only.

## V28 performance estimates
Shared estimator on vehicle finder, configuration and request details. Existing exact vehicle/transmission targets take priority. Automatic estimates use explicitly identifiable induction categories and available stock BHP/torque. Missing torque is not fabricated; ambiguous engines and hybrids require review. Stage 2 assumes suitable hardware. No database migration or new API key. Existing V27 migration remains required if not already applied.

## V29 integration preview (not production-ready)
Run v29.sql after previous migrations. Keep GOCHIP_ENABLED=false. The provider session response token property and stage2 service code are assumptions requiring confirmation. No automatic download is implemented: signed webhook payloads are stored in gochip_events for inspection, not interpreted. No provider catalogue integration is implemented; engine IDs must be manually verified and entered into gochip_engine_links using a JSON array string of lowercased trimmed make, model, year, engine, bhp, transmission as vehicle_key. Never guess IDs. Unmapped orders stay manual. Ambiguous paid submissions stay in the separate provider queue and must be reconciled with the provider before any retry or refund. No live calls were made. Verify Vercel raw webhook body handling in deployment before enabling callbacks. Rotate exposed API key. Existing performance estimates remain unchanged.
