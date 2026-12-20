import { describe, expect, it } from "vitest";
import { trackerScriptUrl } from "./tracker";

describe("trackerScriptUrl", () => {
  it("uses an explicit address first", () => {
    expect(trackerScriptUrl({ UMAMI_SCRIPT_URL: " https://stats.example.org/s.js ", UMAMI_API_URL: "http://localhost:3001/api" })).toBe("https://stats.example.org/s.js");
  });
  it("follows your own Umami when only its API address is set", () => {
    expect(trackerScriptUrl({ UMAMI_API_URL: "http://localhost:3001/api" })).toBe("http://localhost:3001/script.js");
    expect(trackerScriptUrl({ UMAMI_API_URL: "https://stats.example.org/api/" })).toBe("https://stats.example.org/script.js");
  });
  it("uses Umami Cloud otherwise, including when a Cloud key is set", () => {
    expect(trackerScriptUrl({})).toBe("https://cloud.umami.is/script.js");
    expect(trackerScriptUrl({ UMAMI_API_KEY: "k", UMAMI_API_URL: "https://api.umami.is/v1" })).toBe("https://cloud.umami.is/script.js");
    expect(trackerScriptUrl({ UMAMI_API_URL: "not a url" })).toBe("https://cloud.umami.is/script.js");
  });
});
