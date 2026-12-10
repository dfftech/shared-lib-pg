import { describe, expect, test } from "bun:test";
import { readRequestToken } from "../src/context/request-headers.ts";
function headersOf(values: Record<string, string>): Headers {
  return new Headers(values);
}
describe("readRequestToken", () => {
  test("cookie token, jwt or bearer is the first choice", () => {
    expect(readRequestToken(headersOf({ cookie: "a=1; token=abc" }))).toBe("abc");
    expect(readRequestToken(headersOf({ cookie: "JWT=def" }))).toBe("def");
    expect(readRequestToken(headersOf({ cookie: "bearer=Bearer%20ghi" }))).toBe("ghi");
  });
  test("cookie wins over the authorization header", () => {
    const headers = headersOf({ cookie: "token=from-cookie", authorization: "Bearer from-header" });
    expect(readRequestToken(headers)).toBe("from-cookie");
  });
  test("authorization header when there is no token cookie", () => {
    expect(readRequestToken(headersOf({ cookie: "theme=dark", authorization: "Bearer h1" }))).toBe("h1");
    expect(readRequestToken(headersOf({ authorization: "JWT h2" }))).toBe("h2");
    expect(readRequestToken(headersOf({}))).toBeUndefined();
  });
});
