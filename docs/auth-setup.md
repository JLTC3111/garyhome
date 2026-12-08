# Current staff account workflow

Use **Studio → Team Access** and enter the recipient’s email, name and intended role. Team Access checks the login and offers an invitation, verification resend, role assignment or access management. A recipient with a pending invitation verifies their email and accepts through the Home invitation screen. [Home staff onboarding](home-staff-onboarding.md)

# Customer email sign-in and staff accounts

Customers register and sign in with a personal email and password at `/account`. Email signup requires mailbox confirmation. Staff use `/admin` with a company or Gmail account explicitly assigned by an owner or administrator. Registering with any allowed address does not grant Studio access. The existing confirmed owner account remains available for administration.

`/login` is a portal chooser. The public header and footer label customer and staff access separately. Each login page has a portal switcher and a link to the other login; switching portals does not change the current session or grant staff access. Password recovery returns confirmed staff to Studio and customers to their account.

## Configure the Gary Home project

Use project **`duyiihsmaqfgwezmsnjs`**. Confirm the project ID before editing its configuration.

1. Ensure the CMS and customer portal migrations are applied. For an existing project, apply the existing [staff access migration](../supabase/migrations/20261022042327_customer_social_auth_staff_access.sql) after the earlier migrations. Its applied filename is retained; its SQL defines staff domains, membership and role management. After the existing migrations, apply [the Gmail, inbox and deletion migration](../supabase/migrations/20261024173814_staff_gmail_inbox_and_deletion_controls.sql) once to an existing project. Fresh projects can use `supabase/setup.sql`, then `supabase/owner.sql` after creating and confirming the owner user. Do not run the full setup file over an existing database.
2. In [Authentication → Sign In / Providers](https://supabase.com/dashboard/project/duyiihsmaqfgwezmsnjs/auth/providers), enable **Email**, email/password signup and email confirmation. Keep other sign-in methods disabled. Hosted settings are managed in the dashboard; changing the repository's local configuration does not update the hosted project.
3. Configure production email delivery/SMTP for confirmations, password recovery and staff invitations. Use the prepared Gary Home invitation and recovery templates described below. Other email types can retain their normal Supabase confirmation links.
4. In [URL Configuration](https://supabase.com/dashboard/project/duyiihsmaqfgwezmsnjs/auth/url-configuration), set **Site URL** to `https://www.garyhome.vn`. The local preview uses `http://127.0.0.1:3000`. Customer sign-in and customer password recovery stay on the www origin. Do not change Site URL to the staff host.
5. For a separate development Auth project, add these exact local **Redirect URLs** for the origins you use:

   ```text
   http://127.0.0.1:3000/account
   http://127.0.0.1:3000/auth/reset
   http://127.0.0.1:3000/auth/invite
   http://localhost:3000/account
   http://localhost:3000/auth/reset
   http://localhost:3000/auth/invite
   ```

   At deployment, keep the www account, reset and invite URLs, and add the staff portal recovery URLs. Staff password email uses the staff origin, so Supabase rejects those messages until these exact URLs are allowed:

   ```text
   https://www.garyhome.vn/account
   https://www.garyhome.vn/auth/reset
   https://www.garyhome.vn/auth/invite
   https://www.garyhome.vn/auth/callback
   https://staff.garyhome.vn/auth/reset
   https://staff.garyhome.vn/auth/invite
   https://staff.garyhome.vn/auth/callback
   ```

   The routes handle signup confirmation, password recovery and staff password setup respectively. Keep the redirects required by the other applications on the shared project. Customer recovery links stay on www.

   Home signups using the hosted Auth project always request `https://www.garyhome.vn/account`, including signups made from a local or preview frontend. If the verification URL in a new signup email still carries a loopback destination, check the hosted Site URL, the exact account redirect, and the Confirm signup template. The default `{{ .ConfirmationURL }}` includes the Auth redirect. Local `supabase/config.toml` applies to the local stack.
6. Set the app's existing `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in the ignored `.env` file and the production runtime. For new staff invitations, also set the server-only `SUPABASE_SECRET_KEY`. The legacy `SUPABASE_SERVICE_ROLE_KEY` is supported as a server-only fallback. Never prefix a secret with `NEXT_PUBLIC_` or `VITE_`, commit it, or share it in chat. Restart the development server after environment changes.

Hosting audience and platform access controls are separate from these application accounts.

## Customer accounts

- Open `/account` and choose **Create an account**.
- Enter a name, personal email and password of at least 12 characters. Re-enter the same password in **Confirm password** and agree to the privacy policy.
- Follow the mailbox confirmation link, then sign in with email and password.
- Use **Forgot password?** to request a reset link. Complete password recovery at `/auth/reset` using the link from the email.
- Customers can save homes, manage their details, see their enquiries and viewing requests, and read team updates. Customer registration creates no staff membership.

Auth sessions stay in the browser and use the SDK's automatic refresh. Email-link handling remains enabled for confirmation, recovery and invitation flows. Password setup is bound to the email link's intended account; changing accounts cannot redirect that password write to another user.

## Staff and owner access

Allowed staff email domains are **`@garyhome.com`, `@icue.vn` and `@gmail.com`**. The existing bootstrap owner is preserved. If allowed domains change, update `public.staff_settings.email_domains` as the database owner and verify staff access afterwards.

A staff manager, administrator, or owner opens **Studio → Team access** and enters the staff member's full name, exact company or Gmail email and role.

| Role | Access |
| --- | --- |
| Owner | Studio, customers and staff management; can appoint administrators and delete listings, enquiries and eligible staff assignments. |
| Administrator | Studio, customers, staff invitations and assignments; can delete listings, enquiries and ordinary staff assignments; cannot edit owners, other administrators or their own access. |
| Manager | Properties, customers and site content, plus public card ordering. May manage the lower Staff role. |
| Staff | Properties, media, site content, neighbourhoods and customers. No staff management or public card ordering. |
| Customer | Their own details, saved homes, enquiries and viewings. No Studio access. |

For a new email, the server sends an Auth invitation. The recipient confirms their mailbox, chooses a password and accepts at `/auth/invite`. For an existing unverified signup, the server resends signup verification and the recipient accepts using their existing login. A valid acceptance grants exactly the role on the pending Home invitation.

For an already verified Auth account without a pending invitation or Home access, **Assign role** grants the selected role using the current verified identity. The staff member manages password recovery independently. This assignment works without the invitation secret.

Use **Send password link** on an active team member to request an email link; the server resolves the actual assigned email and enforces the target role. Owners can request resets for ordinary staff and administrators, administrators for ordinary staff, and both for their own account. Protected owner accounts cannot be reset by someone else. Staff with an unverified existing login must finish mailbox verification before assignment. Customers and staff can also use **Forgot password?** in their respective login portals.

The provider captures invite/recovery identity before Supabase consumes the URL. A `PASSWORD_RECOVERY` redirect reaching the homepage is routed to `/auth/reset` without reloading the recovered session. The password form and authenticated write must still match the link account. A successful request means Auth accepted it, not that the recipient inbox has received it; verify SMTP and the production redirect allow list with a real mailbox.

Use **Delete access** to remove an ordinary staff assignment permanently while preserving the Auth account and customer history. Only owners can remove administrators. Nobody can remove their own assignment or an owner account. Use **Disable access** to revoke an ordinary staff assignment without deleting their Auth identity or customer data. Database policies check the current confirmed email, exact allowed domain and active membership. Authorization uses server-managed membership; user-editable profile metadata cannot grant a staff role. Owners and the acting administrator's own account are protected.

The **Pending invitations** section shows the latest confirmed email request and resend cooldown. It supports renewal, role edits and revocation. Timed-out requests can be reconciled by reopening the invitation. SMTP acceptance and Home access are separate outcomes.

## Verify the setup

- [ ] Register with a personal email, follow the confirmation email and sign in.
- [ ] Confirm registration does not grant Studio access or another customer's data.
- [ ] Sign out and sign in again; reload the account page.
- [ ] Request a password reset and complete it from the email link.
- [ ] Invite an eligible company or Gmail address, confirm it and set a staff password.
- [ ] Assign an existing company or Gmail account and verify its role permissions.
- [ ] Disable an ordinary staff assignment and confirm Studio access is revoked.
- [ ] Confirm the existing owner can still administer the site.
- [ ] Check English/Vietnamese forms and recovery after inactivity.
- [ ] Repeat confirmation, reset and invitation links on the production domain.

Run the target project's Security Advisor when applying database migrations. Local tests cover password identity binding, Postgres policies, API authorization, staff roles, invitation failures, bilingual forms and recovery after inactivity. They do not replace real email delivery and browser verification.

## Diagnose an unavailable customer portal

If the account shows “The customer portal is not available yet,” run the read-only [customer portal diagnostic](../supabase/diagnostics/customer-portal.sql) in the target project's SQL Editor. It returns a single row with missing tables, missing columns and the staff function checks. Empty `missing_tables` and `missing_columns` arrays mean those schema items exist; both function flags should be `true`. This diagnostic reads schema metadata only.

The customer schema is defined by [the customer portal migration](../supabase/migrations/20261021201948_customer_portal.sql). Apply it only when its four new tables and enquiry columns are absent. If only some items are missing, inspect the result before preparing a targeted repair: the migration is transactional but is not designed to be rerun on an already-created schema. Do not rerun `setup.sql` on an existing project.

References: [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords), [email templates](https://supabase.com/docs/guides/auth/auth-email-templates), [redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls).

## Enquiry reads and content deletion

Opening an enquiry from the overview, inbox or customer directory records the first read time and staff reader privately. The inbox badge counts unread enquiries. Read tracking does not change the customer conversation status or overwrite internal notes. Failed read writes keep the enquiry unread and offer a retry when it is reopened.

Only owner and administrator roles can delete listings and enquiries, after a confirmation dialog. Database policies enforce this even for direct API requests. Listing deletion removes the public listing, favourites and manual card-order references, while preserving enquiries, internal notes, feedback and assistance reports. Enquiry and commission records retain the original property ID label and address; commission reviews remain available. Deleting an enquiry permanently deletes that conversation and its private notes.

The Gmail/inbox/deletion migration has been applied to `duyiihsmaqfgwezmsnjs`. Read-only verification confirmed all three allowed domains, private read columns, owner/admin delete policies and preserved property-assistance references. Existing production listing, enquiry and staff counts were unchanged. Security Advisor still reports the pre-existing [disabled leaked-password protection setting](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection); no new security findings were introduced. Real mailbox delivery and browser visual checks were not exercised by the local test suite.

## Invitation page and custom messages

The setup screen now supports valid invitation links, the older `/auth/callback` route and a fresh-password-email form for expired or missing links. Branded English/Vietnamese invitation and recovery templates are available in `supabase/templates/`. They require activation in hosted Supabase Auth settings; the repository only selects them for local Supabase. Follow [staff-password-email-setup.md](staff-password-email-setup.md) for the exact templates, subjects and redirect configuration. Old expired emails must be replaced with a fresh email; opening a bare setup URL cannot authorize a password change.
