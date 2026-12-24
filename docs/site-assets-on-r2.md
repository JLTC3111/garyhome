# Site photos on R2

The photos in `public/images` and `public/vinhomes_affiliation` can be served from an R2 custom domain. This is off until `NEXT_PUBLIC_ASSET_ORIGIN` is set in Netlify. Icons, fonts, seasonal art and the shared app files stay with the site. Keep the photos in `public/`: older links use them, and the site returns to them when the setting is removed.

1. Create a new R2 bucket, `gary-home-assets`. Do not reuse a listing-photo bucket, because those have automatic cleanup.
2. Connect the custom domain in the bucket's settings and wait for **Active**. Leave the `r2.dev` address off.
3. Create an Object Read & Write token for this bucket only. Put these in `.env.r2-assets`, which Git ignores: `R2_ASSETS_ACCOUNT_ID`, `R2_ASSETS_BUCKET`, `R2_ASSETS_ACCESS_KEY_ID`, `R2_ASSETS_SECRET_ACCESS_KEY`.
4. Upload: `node --env-file=.env.r2-assets scripts/upload-site-assets.mjs --apply`. It is safe to repeat and never deletes.
5. Check the public domain: `node scripts/upload-site-assets.mjs --check https://home-media.garyagency.com`.
6. When every file matches, set `NEXT_PUBLIC_ASSET_ORIGIN` to that address in Netlify for Production, and deploy again.

After adding or changing a photo, repeat steps 4 and 5 before deploying. Give a changed photo a new file name.
