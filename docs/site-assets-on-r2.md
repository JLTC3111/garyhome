# Site photos on R2

The photos in `public/images` and `public/vinhomes_affiliation` can be served from an R2 custom domain. This is off until `NEXT_PUBLIC_ASSET_ORIGIN` is set in Netlify. Icons, fonts, seasonal art and the shared app files stay with the site. Keep the photos in `public/`: older links use them, and the site returns to them when the setting is removed.

1. Create a new R2 bucket, `gary-home-assets`. Do not reuse a listing-photo bucket, because those have automatic cleanup.
2. Connect the custom domain in the bucket's settings and wait for **Active**. Leave the `r2.dev` address off.
3. Create an Object Read & Write token for this bucket only. Put these in `.env.r2-assets`, which Git ignores: `R2_ASSETS_ACCOUNT_ID`, `R2_ASSETS_BUCKET`, `R2_ASSETS_ACCESS_KEY_ID`, `R2_ASSETS_SECRET_ACCESS_KEY`.
4. Upload: `node --env-file=.env.r2-assets scripts/upload-site-assets.mjs --apply`. It is safe to repeat and never deletes.
5. Check the public domain: `node scripts/upload-site-assets.mjs --check https://home-media.garyagency.com`.
6. When every file matches, set `NEXT_PUBLIC_ASSET_ORIGIN` to that address in Netlify for Production, and deploy again.

After adding or changing a photo, repeat steps 4 and 5 before deploying. Give a changed photo a new file name.

# Listing photos and videos on a custom domain

Listing files are in `garyhome-r2-production`. Their saved addresses use its `r2.dev` address. `NEXT_PUBLIC_LISTING_MEDIA_ORIGIN` changes only the address visitors load, so saved listings, drafts and cleanup records keep working.

1. In Cloudflare, connect `listing-media.garyagency.com` to `garyhome-r2-production` and wait for **Active**. Never connect a domain to the `-drafts` or `-deletion` buckets.
2. Open one published listing photo with its `r2.dev` host replaced by the new domain. It must show the photo.
3. Set `NEXT_PUBLIC_LISTING_MEDIA_ORIGIN=https://listing-media.garyagency.com` in Netlify for Production and deploy again.

Keep `R2_PUBLIC_ORIGIN_PRODUCTION` unchanged, and leave the bucket's `r2.dev` address on: it is the saved identity of every file, and older shared links use it. To switch back, remove the new setting and deploy.
