// Crawlers and scripts that download pages without bringing visitors. Search engines
// and link previews (Googlebot, bingbot, facebookexternalhit) must stay allowed.
// A user agent is only a claim, so this saves bandwidth and is not a security control.
export const BLOCKED_CRAWLERS = ["Amazonbot", "Bytespider", "meta-externalagent", "meta-externalfetcher", "meta-webindexer"];
const names = [...BLOCKED_CRAWLERS, "python-requests", "python-urllib", "aiohttp", "python-httpx", "scrapy"];
const blocked = new RegExp(names.join("|"), "i");
/** The same rule for next.config.ts, whose header patterns are case-sensitive. */
export const BLOCKED_CRAWLER_PATTERN = `.*(?:${names.map(name => name.replace(/[a-z]/gi, letter => `[${letter.toUpperCase()}${letter.toLowerCase()}]`)).join("|")}).*`;

export function isBlockedCrawler(userAgent: string | null) {
  return !!userAgent && blocked.test(userAgent);
}
