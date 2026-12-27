# Visible WebStudio

Needs Node.js 22.13 or newer. No packages to install.

    ADMIN_PASSWORD="choose-a-long-password" npm start

(Windows PowerShell: `$env:ADMIN_PASSWORD="..."; npm start`)

- Site: http://localhost:3000
- Inbox: http://localhost:3000/admin (user `admin`)

## Going live
Use a Node host with HTTPS and a persistent disk, and set `DB_FILE` to a path on that disk.
Behind a proxy, the rate limit (20 per 10 minutes) is shared by all visitors.
No email notification is sent; check the inbox.
