# Gary Home staff onboarding

Team Access checks the current Auth account and Home membership before offering a send, resend, assignment or access action. A new recipient receives a Supabase invitation. An existing unverified signup receives a new signup confirmation. An unverified Auth invite continues through Supabase’s invitation flow. All new onboarding requests use `https://staff.garyhome.vn/auth/invite`.

The recipient verifies the mailbox and accepts the Home invitation. A new invitee chooses their password as part of acceptance. An existing signup keeps their password. After an authorized acceptance, the signed-in recipient can open Studio with the intended role. Older links without a pending Home record can still verify the mailbox and set a password. A manager can start a pending Home invitation for an unverified legacy account or directly assign a verified account.

## Invitation records

Home invitations expire after seven days. Auth verification links have their own expiry, so an administrator can resend an expired email link while its Home invitation is still open. Renewing an expired Home invitation starts a fresh seven-day period. Team Access reserves each address for 90 seconds and limits managers to 15 Home invitation email attempts per hour. Supabase sending limits apply as well.

The list shows the last confirmed request and remaining cooldown where available. A send becomes confirmed when Supabase accepts the request and its stored verification timestamp advances. Inbox delivery is unverified. The saved request ID reconciles retries after a lost response. An explicit retry after the cooldown may send a fresh email when Auth accepted a prior request whose response was lost.

Acceptance requires the signed-in, verified recipient and the current Home invitation. The database checks the bound identity, current email, expiry, revocation, authorizing manager, current role hierarchy and existing Home membership. An authorized role edit or renewal records who approved it. Revocation and acceptance serialize on the same invitation. Removing an accepted member’s access remains a separate Team Access action.

## Release requirements

- Apply [the Home onboarding migration](../supabase/migrations/20261208134952_home_staff_onboarding.sql) before deploying the matching Home code. The migration depends on the existing Home staff eligibility and invitation cooldown migrations. Verify the target’s migration history first.
- Confirm that the hosted Auth allow list includes the exact staff invitation callback. The invitation and signup templates must honor the requested redirect. The default signup template’s `{{ .ConfirmationURL }}` carries it. Keep customer and other applications’ Auth redirects and verification settings in place.
- Run a mailbox test in an authorized environment before rollout. Check a new invitation and a signup resend and verify that both land on the staff callback and grant the selected Home role after acceptance.

## Local verification

The focused route and React tests use real Home SQL in PGlite with fixture Auth and email delivery. They cover new and existing accounts, verification and acceptance, role updates, renewal, cooldown and rate limits, lost responses, revocation, conflicting requests, and unauthorized callers. Hosted Auth behavior, inbox delivery, multi-connection Postgres scheduling and visual appearance require separate verification.
