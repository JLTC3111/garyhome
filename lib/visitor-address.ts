import { visitorAddressHeader } from "./runtime-env";

/**
 * Identifies the visitor who sent a request, so that each visitor has their own limit on forms.
 * One IPv6 connection can use every address in its /64 block, so a whole block counts as one visitor.
 */
export function visitorAddress(request: Request) {
  // If a header ever holds several addresses, the host added the last one.
  const address = request.headers.get(visitorAddressHeader)?.split(",").pop()?.trim().toLowerCase();
  if (!address) return "local";
  const ipv4 = address.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (ipv4 || !address.includes(":")) return ipv4 ?? address;
  const [start, end = []] = address.split("::").map(part => part.split(":").filter(Boolean));
  const groups = [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
