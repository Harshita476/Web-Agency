# Visible WebStudio

Needs Node.js 22.13 or newer. No packages to install.

    ADMIN_PASSWORD="choose-a-long-password" STAFF_PASSWORD="another-password" npm start

(Windows PowerShell: `$env:ADMIN_PASSWORD="..."; $env:STAFF_PASSWORD="..."; npm start`)

- Site: http://localhost:3000
- Enquiry inbox: http://localhost:3000/admin (user `admin`)
- Imli & Oak café: http://localhost:3000/cafe/index.html (staff login uses STAFF_PASSWORD)

## Keeping café data (Supabase)
1. Create a Supabase project.
2. Run `supabase.sql` in its SQL Editor.
3. In Render > Environment, add `SUPABASE_URL` (the project URL), `SUPABASE_KEY` (the secret key) and `STAFF_PASSWORD`.

Never commit the secret key. Without these two Supabase settings the café uses the local file, which Render's free plan wipes.

## Going live
Use a Node host with HTTPS. Contact-form enquiries are still stored in `DB_FILE`, so they need a persistent disk.
Behind a proxy, the enquiry rate limit (20 per 10 minutes) is shared by all visitors.
No email notification is sent; check the inbox.
