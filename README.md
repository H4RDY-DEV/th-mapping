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
