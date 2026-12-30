# Site photos on R2

The photos in `public/images` and `public/vinhomes_affiliation` can be served from an R2 custom domain. This is off until `NEXT_PUBLIC_ASSET_ORIGIN` is set in Netlify. The homepage frost picture moves with them. Icons, fonts, the Xmas lettering and the shared app files stay with the site. Keep the photos in `public/`: older links use them, and the site returns to them when the setting is removed.

1. Create a new R2 bucket, `gary-home-assets`. Do not reuse a listing-photo bucket, because those have automatic cleanup.
2. Connect the custom domain in the bucket's settings and wait for **Active**. Leave the `r2.dev` address off.
3. Create an Object Read & Write token for this bucket only. Put these in `.env.r2-assets`, which Git ignores: `R2_ASSETS_ACCOUNT_ID`, `R2_ASSETS_BUCKET`, `R2_ASSETS_ACCESS_KEY_ID`, `R2_ASSETS_SECRET_ACCESS_KEY`.
4. Upload: `node --env-file=.env.r2-assets scripts/upload-site-assets.mjs --apply`. It is safe to repeat and never deletes.
5. Check the public domain: `node scripts/upload-site-assets.mjs --check https://home-media.garyagency.com`.
6. When every file matches, set `NEXT_PUBLIC_ASSET_ORIGIN` to that address in Netlify for Production, and deploy again.

After adding or changing a photo, repeat steps 4 and 5 before deploying. Give a changed photo a new file name.

# Music

The song behind the play button is only in R2: `music/mixkit-a-very-happy-christmas-897.mp3` in `gary-home-assets`. Do not add it to `public/`, because Netlify would then serve a copy too. It downloads only when a visitor presses play. The button is one of the Xmas effects: a visitor removes it with their switch, and `NEXT_PUBLIC_HOME_FESTIVE_LIGHTS=0` removes it for everyone after the next deploy. The song comes from Mixkit, whose free music licence covers websites and needs no credit.

To change the song, upload the new file, then put its address in `components/music-button.tsx` and deploy. Browsers keep a song for a year, so never use a name twice. The colours of the button are at the top of `app/music-button.css`.

```
npx wrangler r2 object put gary-home-assets/music/<name>.mp3 --remote --file <path to the file> \
  --content-type audio/mpeg --cache-control "public, max-age=31536000, immutable"
```

# Listing photos on a custom domain

Listing files are in `garyhome-r2-production`. Their saved addresses use its `r2.dev` address. `NEXT_PUBLIC_LISTING_MEDIA_ORIGIN` changes only the address visitors load, so saved listings, drafts and cleanup records keep working.

1. In Cloudflare, connect `listing-media.garyagency.com` to `garyhome-r2-production` and wait for **Active**. Never connect a domain to the `-drafts` or `-deletion` buckets.
2. Open one published listing photo with its `r2.dev` host replaced by the new domain. It must show the photo.
3. Set `NEXT_PUBLIC_LISTING_MEDIA_ORIGIN=https://listing-media.garyagency.com` in Netlify for Production and deploy again.

Keep `R2_PUBLIC_ORIGIN_PRODUCTION` unchanged, and leave the bucket's `r2.dev` address on: it is the saved identity of every file, and older shared links use it. To switch back, remove the new setting and deploy.

# Older listing photos, copied as people view them

Most photos added before December 21, 2026 are stored in the Supabase bucket `property-media`, and every view counts towards Supabase's egress limit. The Worker in `cloudflare/listing-photos.mjs` shows them from R2 instead. The first view of a photo copies it from Supabase into `gary-home-listing-media`. Later views use the copy, even if Supabase is refusing requests.

`NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN` changes only the address visitors load. Saved listings, drafts and cleanup records keep the Supabase address. The data inside each public page uses the new address too, because crawlers download the addresses they find there.

1. Sign in to Cloudflare: `npx wrangler login`.
2. Create the Worker with its bucket and domain: `npx wrangler deploy --config cloudflare/wrangler.jsonc`.
3. Open one older photo with everything up to `property-media/` replaced by `https://home-photos.garyagency.com/`. It must show the photo, and the file must appear in the bucket.
4. `netlify.toml` sets `NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN=https://home-photos.garyagency.com`. It takes effect with the next deploy, and replaces any value set in Netlify itself.

To switch back, remove that line from `netlify.toml` and deploy. Workers Free allows 100,000 requests a day. Past that, these photos stop loading until midnight UTC.

**Do not delete the originals in Supabase.** The saved addresses still point to them. All 4,513 photos in published listings were copied in advance on December 26, 2026. Any other photo is copied when it is first viewed. A photo that Studio removes from Supabase keeps its R2 copy, but no page links to it.
