import { describe, expect, test } from "bun:test";
import { DEFAULT_CORS, buildDefaultConfig } from "../src/config/app-config.ts";
import { buildCorsHeaders } from "../src/plugins/cors-plugin.ts";
describe("cors defaults", () => {
  test("enabled, every origin, method and header", () => {
    const config = buildDefaultConfig().cors ?? DEFAULT_CORS;
    expect(config).toEqual({ isEnabled: true, origins: ["*"], methods: ["*"], headers: ["*"] });
  });
  test("preflight gets allow headers", () => {
    const config = buildDefaultConfig().cors ?? DEFAULT_CORS;
    const init = { method: "OPTIONS", headers: { origin: "http://a.test", "access-control-request-method": "PUT", "access-control-request-headers": "x-tenant-id" } };
    const request = new Request("http://x.test/a", init);
    const headers = buildCorsHeaders(config, request);
    expect(headers.get("access-control-allow-origin")).toBe("*");
    expect(headers.get("access-control-allow-methods")).toBe("*");
    expect(headers.get("access-control-allow-headers")).toBe("x-tenant-id");
  });
  test("listed origins only", () => {
    const base = buildDefaultConfig().cors ?? DEFAULT_CORS;
    const config = { ...base, origins: ["http://a.test"] };
    const good = new Request("http://x.test/a", { headers: { origin: "http://a.test" } });
    const bad = new Request("http://x.test/a", { headers: { origin: "http://b.test" } });
    expect(buildCorsHeaders(config, good).get("access-control-allow-origin")).toBe("http://a.test");
    expect(buildCorsHeaders(config, bad).has("access-control-allow-origin")).toBe(false);
  });
});
