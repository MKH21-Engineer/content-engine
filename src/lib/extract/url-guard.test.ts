import { describe, it, expect } from "vitest";
import { isPrivateIp, assertPublicHttpUrl } from "./url-guard";

describe("isPrivateIp", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "2002:7f00:1::",
  ])("blocks %s", (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s", (ip) => expect(isPrivateIp(ip)).toBe(false),
  );

  it("treats garbage as private", () => expect(isPrivateIp("not-an-ip")).toBe(true));
});

describe("assertPublicHttpUrl", () => {
  it("accepts normal public URLs and strips the hash", () => {
    expect(assertPublicHttpUrl("https://example.com/post#section").toString()).toBe("https://example.com/post");
    expect(assertPublicHttpUrl("http://example.com:80/x").hostname).toBe("example.com");
  });
  it.each([
    "file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "not a url",
    "https://user:pw@example.com/", "https://example.com:8080/",
    "http://localhost/", "http://foo.localhost/", "http://printer.local/", "http://db.internal/",
    "http://127.0.0.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://169.254.169.254/latest/meta-data",
    "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://10.0.0.5/",
  ])("rejects %s", (u) => expect(() => assertPublicHttpUrl(u)).toThrow());
});
