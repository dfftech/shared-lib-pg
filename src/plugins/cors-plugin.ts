import { Elysia } from "elysia";
import { buildDefaultConfig, readAppConfig, type CorsConfig } from "../config/app-config.ts";
type FetchFunction = (request: Request, ...rest: any[]) => Response | Promise<Response>;
export const CORS_PLUGIN_NAME = "shared-lib-pg/cors";
const PREFLIGHT_MAX_AGE_SECONDS = "86400";
function isWildcard(values: string[]): boolean {
  return values.includes("*");
}
export function readAllowedOrigin(config: CorsConfig, origin: string | null): string | undefined {
  if (isWildcard(config.origins)) {
    return "*";
  }
  if (origin !== null && config.origins.includes(origin)) {
    return origin;
  }
  return undefined;
}
export function buildCorsHeaders(config: CorsConfig, request: Request): Headers {
  const headers = new Headers();
  const origin = request.headers.get("origin");
  const allowedOrigin = readAllowedOrigin(config, origin);
  if (allowedOrigin === undefined) {
    return headers;
  }
  headers.set("access-control-allow-origin", allowedOrigin);
  if (allowedOrigin !== "*") {
    headers.append("vary", "Origin");
  }
  const isPreflight = request.method === "OPTIONS" && request.headers.has("access-control-request-method");
  if (!isPreflight) {
    return headers;
  }
  const methods = isWildcard(config.methods) ? "*" : config.methods.join(", ");
  headers.set("access-control-allow-methods", methods);
  const requestedHeaders = request.headers.get("access-control-request-headers");
  const allowedHeaders = isWildcard(config.headers) ? (requestedHeaders ?? "*") : config.headers.join(", ");
  headers.set("access-control-allow-headers", allowedHeaders);
  headers.set("access-control-max-age", PREFLIGHT_MAX_AGE_SECONDS);
  return headers;
}
function copyHeaders(target: Headers, source: Headers): void {
  for (const [name, value] of source) {
    target.set(name, value);
  }
}
async function runFetchWithCors(
  config: CorsConfig,
  fetch: FetchFunction,
  request: Request,
  ...rest: any[]
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(config, request);
  const isPreflight = request.method === "OPTIONS" && request.headers.has("access-control-request-method");
  if (isPreflight) {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  const response = await fetch(request, ...rest);
  copyHeaders(response.headers, corsHeaders);
  return response;
}
function wrapFetchWithCors(config: CorsConfig, fetch: FetchFunction): FetchFunction {
  return runFetchWithCors.bind(null, config, fetch);
}
export function corsPlugin() {
  const appConfig = readAppConfig();
  const defaultCors = buildDefaultConfig().cors;
  const config: CorsConfig = appConfig.cors ?? defaultCors;
  const plugin = new Elysia({ name: CORS_PLUGIN_NAME, seed: config });
  if (!config.isEnabled) {
    return plugin;
  }
  const wrapFetch = wrapFetchWithCors.bind(null, config);
  return plugin.wrap(wrapFetch);
}
