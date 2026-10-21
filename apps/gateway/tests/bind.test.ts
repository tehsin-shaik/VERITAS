import { describe, expect, it } from "vitest";
import { assertSafeBind } from "../src/bind.js";

describe("gateway bind address", () => {
  it("allows loopback addresses", () => {
    for (const host of ["127.0.0.1", "127.1.2.3", "localhost", "::1"])
      expect(() => assertSafeBind(host, false)).not.toThrow();
  });

  it("refuses other addresses unless remote access is explicitly allowed", () => {
    for (const host of ["0.0.0.0", "::", "192.168.1.20", "127.0.0.1.example.com"])
      expect(() => assertSafeBind(host, false)).toThrow(/EDR_ALLOW_REMOTE/);
    expect(() => assertSafeBind("0.0.0.0", true)).not.toThrow();
  });
});
