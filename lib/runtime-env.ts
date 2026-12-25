// Default server runtime for Next.js on Vercel and other Node hosts.
// The Sites/Vite build aliases this module to runtime-env.cloudflare.ts.
export const runtimeEnv: Record<string, string | undefined> = process.env;
export const seoAuditTransport = "pinned" as const;
// The host fills in this header with the visitor's address. Visitors can send the other ones themselves.
// Netlify is the default because it does not set NETLIFY while the site runs, only while it builds.
export const visitorAddressHeader = process.env.VERCEL === "1" ? "x-forwarded-for" : "x-nf-client-connection-ip";
