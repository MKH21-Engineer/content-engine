/**
 * Where the browser loads the Umami tracker from. UMAMI_SCRIPT_URL wins. With your own Umami (API address set, no Cloud key)
 * it's that Umami's /script.js. Otherwise Umami Cloud's.
 */
export function trackerScriptUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.UMAMI_SCRIPT_URL?.trim();
  if (explicit) return explicit;
  const api = env.UMAMI_API_URL?.trim();
  if (api && !env.UMAMI_API_KEY?.trim()) {
    try {
      return `${new URL(api).origin}/script.js`;
    } catch {
      /* fall through to Umami Cloud */
    }
  }
  return "https://cloud.umami.is/script.js";
}
