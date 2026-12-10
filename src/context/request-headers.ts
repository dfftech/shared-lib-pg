// request-headers.ts
// Header names shared with the Encore core stack and shared-lib-web, and readers for them.
// Header values are trimmed and cut to 128 characters before they reach logs.

export const REQUEST_ID_HEADER = "x-request-id";

export const TENANT_HEADER = "x-tenant-id";

export const BRANCH_HEADER = "x-branch-id";

export const SESSION_ID_HEADER = "x-session-id";

export const TRACE_ID_HEADER = "x-trace-id";

export const TRACEPARENT_HEADER = "traceparent";

export const AUTHORIZATION_HEADER = "authorization";
export const COOKIE_HEADER = "cookie";
/** Cookie names that can hold the token, in this order. */
export const TOKEN_COOKIE_NAMES = ["token", "jwt", "bearer"];

const MAX_HEADER_VALUE_LENGTH = 128;

const TOKEN_PREFIX = /^(bearer|jwt)\s+/i;

/** Trimmed header value (max 128 characters), or undefined when missing or empty. */
export function readHeaderText(headers: Headers, name: string): string | undefined {
  const value = headers.get(name);
  if (value === null) {
    return undefined;
  }
  const trimmedValue = value.trim();
  if (trimmedValue === "") {
    return undefined;
  }
  return trimmedValue.slice(0, MAX_HEADER_VALUE_LENGTH);
}

/** x-request-id header, or a new UUID. */
export function readRequestIdHeader(headers: Headers): string {
  const requestId = readHeaderText(headers, REQUEST_ID_HEADER);
  return requestId ?? crypto.randomUUID();
}

/** x-session-id header, or undefined when missing or empty. */
export function readSessionIdHeader(headers: Headers): string | undefined {
  return readHeaderText(headers, SESSION_ID_HEADER);
}
/** x-trace-id header, else the trace id of a W3C traceparent header ("00-<trace id>-<span id>-01"). */
export function readTraceIdHeader(headers: Headers): string | undefined {
  const traceId = readHeaderText(headers, TRACE_ID_HEADER);
  if (traceId !== undefined) {
    return traceId;
  }
  const traceparent = readHeaderText(headers, TRACEPARENT_HEADER);
  if (traceparent === undefined) {
    return undefined;
  }
  const parts = traceparent.split("-");
  return parts[1];
}

/** Value of the first of these cookies that is set (names are compared in lower case). */
export function readCookieValue(headers: Headers, names: string[]): string | undefined {
  const cookieHeader = headers.get(COOKIE_HEADER);
  if (cookieHeader === null) {
    return undefined;
  }
  const values = new Map<string, string>();
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex < 1) {
      continue;
    }
    const rawName = part.slice(0, separatorIndex);
    const rawValue = part.slice(separatorIndex + 1);
    const trimmedName = rawName.trim();
    const name = trimmedName.toLowerCase();
    const isKnown = values.has(name);
    if (!isKnown) {
      const value = rawValue.trim();
      values.set(name, value);
    }
  }
  for (const name of names) {
    const value = values.get(name);
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}
function decodeCookieText(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
/** Token of the request: the cookie token / jwt / bearer first, else the authorization header. */
export function readRequestToken(headers: Headers): string | undefined {
  const cookieValue = readCookieValue(headers, TOKEN_COOKIE_NAMES);
  if (cookieValue !== undefined) {
    const decodedValue = decodeCookieText(cookieValue);
    const withoutPrefix = decodedValue.replace(TOKEN_PREFIX, "");
    const cookieToken = withoutPrefix.trim();
    if (cookieToken !== "") {
      return cookieToken;
    }
  }
  return readBearerToken(headers);
}
/** Token of the authorization header without "Bearer " / "JWT ". */
export function readBearerToken(headers: Headers): string | undefined {
  const value = headers.get(AUTHORIZATION_HEADER);
  if (value === null) {
    return undefined;
  }
  const withoutPrefix = value.replace(TOKEN_PREFIX, "");
  const token = withoutPrefix.trim();
  return token === "" ? undefined : token;
}
