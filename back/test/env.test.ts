import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";

const BASE = { DATABASE_URL: "postgresql://localhost/test", JWT_SECRET: "x".repeat(32) };

describe("loadEnv security settings", () => {
  it("parses CORS_ORIGIN as a comma-separated allowlist, empty by default", () => {
    expect(loadEnv(BASE).CORS_ORIGIN).toEqual([]);
    expect(loadEnv({ ...BASE, CORS_ORIGIN: " http://localhost:3001, https://app.example.com " }).CORS_ORIGIN).toEqual([
      "http://localhost:3001",
      "https://app.example.com",
    ]);
  });

  it.each(["*", "localhost:3001", "https://app.example.com/", "https://app.example.com/path", "ftp://app.example.com"])(
    "rejects %s as a CORS origin",
    (origin) => {
      expect(() => loadEnv({ ...BASE, CORS_ORIGIN: origin })).toThrow(/CORS_ORIGIN/);
    },
  );

  it("refuses to start without a JWT_SECRET of at least 32 characters", () => {
    expect(() => loadEnv({ DATABASE_URL: BASE.DATABASE_URL })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...BASE, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
  });
});
