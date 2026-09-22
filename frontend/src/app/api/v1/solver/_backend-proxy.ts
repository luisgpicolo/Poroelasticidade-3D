/**
 * Re-exports from the shared API helpers.
 *
 * This file exists for backward compatibility -- all solver and non-solver
 * routes that already import from "./solver/_backend-proxy" will continue
 * to work without changes.  New routes should import from "../_api-helpers".
 */

export { getBackendUrl, proxyToBackend, proxyJson, proxyRunJson, isVercelEnvironment } from "../_api-helpers";
