# Feedback and property assistance

The Feedback navigation link opens `/feedback`. The Team Activities link has been removed from the top navigation; supplied customer, feedback and team photos remain available in the homepage testimonials section and on `/activities`.

## Customer feedback

- Guests and signed-in customers can submit a name, email, 1–5 rating, message and optional property reference.
- Every submission starts as **New** in Studio and becomes **Published** or **Not approved**. Publication requires the customer's separate optional permission and approval by a staff editor, manager, admin or owner. Reviews from Connect need only the approval.
- Owners and admins can delete a submission. It is gone for good, and so is its published review. Other staff cannot, because reviews name the staff who helped.
- In **Studio → Customer feedback**, select a submission, optionally add a public Gary Home reply, choose a decision and save.
- Public reviews contain only the submitted name, rating, message, optional property, staff reply and publication date. A review from Connect also names who helped the customer. Email and account IDs are not in the public table.
- Signed-in customers can review or withdraw their own feedback in **Customer Portal → Feedback & help** or at the bottom of `/feedback`. Withdrawal also deletes the published copy. Guest submissions do not attach to a future account by matching email; correction/deletion requests go through the team.
- No sample reviews or ratings are seeded. The public review list is empty until real submissions are approved.

### Reviews from Connect

Written Housing feedback sent on Customer Connect arrives in **Studio → Customer feedback**, marked "From Connect". Both sites use the same database, so a trigger in Connect copies it there: name, stars, comment, the representative, and the email if the customer gave one. Phone numbers and feedback on other services stay in Connect. Requests for help have their own page, described below.

- Connect does not ask for permission to publish. Staff read each comment and decide. Reviews sent on Gary Home still need the customer's permission.
- A comment without a name is shown as "Anonymous". Connect asks for a name when someone writes a comment about Housing.
- The published review says "Helped by" and the name the customer wrote. Staff cannot change that name.
- The copied row is separate. Declining or deleting it here does not change the stars Connect counts.

Migration: `supabase/migrations/20261230140000_home_connect_reviews.sql`, then Connect's `20261230150000_customer_connect_home_reviews.sql`. The website also works before they are applied; comments from Connect then simply do not arrive.

`supabase/migrations/20261230190000_home_review_helpers_and_deletion.sql` adds who helped to the public reviews, including those already published, and lets only owners and admins delete feedback. Until it is applied, reviews appear without that name.

### Help requests

**Studio → Customer care → Help requests** lists customers who asked for help on Connect, and customers who left feedback there and want a reply. Any staff editor, manager, admin or owner can read them, set **New**, **In progress** or **Done**, and keep an internal note. The page shows who changed a request last.

- Connect asks only for the message, a name and an email or phone number. It asks who helped and which service only for feedback.
- A new request creates a staff notice in Studio, and a pop-up for staff who are online. Staff get no email.
- Staff cannot change what the customer wrote, add requests or delete them.
- Connect saves the message and this copy together. If the copy fails, the customer is asked to send it again.
- Opening the page reads the newest 200 requests once. Saving returns only the changed one.

Migration: `supabase/migrations/20261230160000_home_help_requests.sql`, then Connect's `20261230170000_customer_connect_home_requests.sql`. Until the first one is applied, the page says that it could not load. Requests sent before the second one are copied when it is applied.

### Traffic

Visitors share one copy of the published reviews, read again at most every 10 minutes (`SHARED_FEEDBACK_SECONDS`). Netlify and the browser keep the page itself for a few minutes more (`lib/page-cache.ts`).

When staff publish or remove a review, Studio calls `POST /api/admin/published-feedback`. It clears every stored copy marked `published-feedback`, on Netlify too, so the next visitor gets the new list. If that call fails, the copies run out by themselves within about 15 minutes.

A browser reads Supabase itself only when a review is published or removed while the section is open, after 10 minutes on the page, or for an hour in the browser where staff made the change. Studio and the public pages have different addresses, so that browser remembers the change in a cookie for `garyhome.vn`.

### Bugs and ideas

The feedback widget has three tabs: **Review** (the form above), **Bugs** and **Ideas**. The `/feedback` page keeps the review form only.

- Bugs and Ideas ask for a message and consent. The email address is optional, and there is no name or star rating.
- The page's path is attached, without its query or hash because those can hold a private link. A bug report also includes the browser and window size.
- They arrive in **Studio → Customer feedback**, where staff can filter by type. They stay **New** until an owner or admin deletes them. They are never published and do not count towards the rating.
- Signed-in customers see them in **Customer Portal → Feedback & help** and can withdraw them.

Migration: `supabase/migrations/20261225120000_home_feedback_bugs_and_ideas.sql`. Apply it before releasing the widget. Until then Studio and customer accounts keep working, and sending a bug or an idea says the form is temporarily unavailable.

### Rating count and average

The testimonials section (homepage and `/activities`), Feedback and Studio show the same totals. In that section the average stands beside the heading and loads when a visitor comes near it. Gary Home counts all its own published reviews, including those beyond the first 6 or 50 cards. Published reviews from Connect are left out there, because Connect already counts their stars. Connect contributes each 1–5 star rating submitted for Housing once, including submissions that also selected another service. Help-only requests are excluded. The average is the sum of all stars divided by the combined count. With no ratings, the average is omitted.

`GET /api/feedback/ratings` reads public Gary Home stars and requests only the count and star total from `https://connect.garyhome.vn/api/ratings/home`. If Connect is unavailable, the summary labels the published-only result. Release the Connect endpoint first so the combined summary is available when Gary Home is released.

## Assistance and commission attribution

Each property sidebar has a telephone Hotline button and a private assistance form. The customer records who helped, the channel, where, date, optional time (Hanoi), notes and their own contact information.

In **Studio → Assistance attribution**, an owner, admin or manager can verify the report, confirm the helper's name, optionally assign an active staff account and keep internal verification notes. The system stores the reviewer and review time. An external referrer can be recorded by name without a staff account. Editors and customers cannot assign credit or access internal verification notes. Customers see their own report and its verification status.

This is an attribution record for commission review. It does not calculate or transfer money. Verification and the actual payout process remain with the team.

## Rental requirements

The three-dot **Requirements / Nhu cầu riêng** button in Find Your Rental opens the existing animated filter panel. It includes bedrooms, bathrooms, property ID, keyword and amenities, including pets, gym, BBQ, outdoor shower and lake view. Amenities match **all** selected choices; a listing is never assumed to have an unrecorded facility. Common legacy spellings such as `Pet-friendly`, `BBQ` and `Lakeview` normalize to the same filters. Editors use the shared amenity list in the property editor.

## Backend

Migration: `supabase/migrations/20261023134954_feedback_and_assistance_reports.sql`.

This migration was applied to the connected Gary Home project `duyiihsmaqfgwezmsnjs`. Other existing projects should apply this migration once, after the earlier migrations. Fresh projects can use the regenerated `supabase/setup.sql`; do not run the complete setup over an existing database. No new environment variables are required.

All four new tables use RLS. Private submission identity comes from `auth.uid()`; insert grants exclude ownership, status and verification fields. Public-facing POST routes validate consent and payloads, verify optional bearer sessions, reject cross-origin requests and provide best-effort per-instance abuse limits. Public and customer reads use explicit field lists. Server writes have timeouts and are never automatically replayed after ambiguous failures.

Verification includes isolated Postgres role/consent/ownership checks, request validation and spoofing tests, existing idle recovery checks, bilingual component rendering, both production builds and TypeScript checks. No production customer submissions were created for testing.
