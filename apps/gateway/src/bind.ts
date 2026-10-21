const LOOPBACK = new Set(["localhost", "::1", "[::1]"]);

/** Dev accounts have no passwords, so the gateway only listens beyond loopback when told to. */
export function assertSafeBind(host: string, allowRemote: boolean): void {
  if (allowRemote || LOOPBACK.has(host) || /^127(\.\d{1,3}){3}$/.test(host)) return;
  throw new Error(
    `Refusing to listen on ${host}: dev accounts have no passwords. ` +
      "Keep HOST on localhost, or set EDR_ALLOW_REMOTE=1 if you accept that risk.",
  );
}
