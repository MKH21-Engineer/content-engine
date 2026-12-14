/** Public-site settings, read from .env. */
export const siteName = () => process.env.SITE_NAME?.trim() || "Content Engine";
export const siteTagline = () => process.env.SITE_TAGLINE?.trim() || "";
export const siteUrl = () => (process.env.SITE_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");

export const formatDate = (d: Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(d) : "";

/** "2026-12-14 09:00 UTC": unambiguous for scheduling and logs. */
export const formatUtc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
