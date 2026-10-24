const LOOPBACK = new Set(["localhost", "::1", "[::1]"]);

/** Shortest EDR_ACCESS_CODE accepted for a gateway reachable beyond loopback. */
export const MIN_ACCESS_CODE_LENGTH = 12;

/**
 * Dev accounts have no passwords of their own, so the gateway only listens beyond loopback
 * behind a shared access code, or when explicitly told to accept the risk.
 */
export function assertSafeBind(host: string, allowRemote: boolean, accessCode = ""): void {
  if (accessCode && accessCode.length < MIN_ACCESS_CODE_LENGTH) {
    throw new Error(`EDR_ACCESS_CODE must be at least ${MIN_ACCESS_CODE_LENGTH} characters.`);
  }
  if (accessCode || allowRemote || LOOPBACK.has(host) || /^127(\.\d{1,3}){3}$/.test(host)) return;
  throw new Error(
    `Refusing to listen on ${host}: dev accounts have no passwords. ` +
      "Keep HOST on localhost, set EDR_ACCESS_CODE to require a shared code at login, " +
      "or set EDR_ALLOW_REMOTE=1 if you accept that risk.",
  );
}
