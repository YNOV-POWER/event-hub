import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { DATABASE_URL } from "../../support/http.js";

/** `back/`, where `src/server.ts` and `node_modules` live. */
const BACK_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const READY_PATTERN = /EventHub API listening on port \d+/;
const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 10_000;

/** Variables read by `src/config/env.ts`: only the ones a test passes reach the server. */
const APP_VARIABLES = [
  "NODE_ENV",
  "LOG_LEVEL",
  "PORT",
  "DATABASE_URL",
  "JWT_SECRET",
  "CORS_ORIGIN",
  "AUTH_RATE_LIMIT_MAX",
  "AUTH_RATE_LIMIT_WINDOW_MS",
  "SENSITIVE_RATE_LIMIT_MAX",
  "SENSITIVE_RATE_LIMIT_WINDOW_MS",
  "TRUST_PROXY",
];

export type ServerEnv = Record<string, string | undefined>;

export interface ExitStatus {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

export interface RunningServer {
  origin: string;
  /** stdout and stderr of the process so far. */
  output: () => string;
  stop: (signal?: NodeJS.Signals) => Promise<ExitStatus>;
}

/** A valid configuration for the API process; `overrides` set or remove (`undefined`) variables. */
export function serverEnv(overrides: ServerEnv = {}): ServerEnv {
  return {
    NODE_ENV: "development",
    DATABASE_URL,
    JWT_SECRET: `e2e-${randomUUID()}`,
    AUTH_RATE_LIMIT_MAX: "100",
    ...overrides,
  };
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  if (address === null || typeof address === "string") {
    throw new Error("Could not reserve a TCP port.");
  }
  return address.port;
}

/** Runs `src/server.ts` as `npm run dev` does (tsx), in its own process, with only the given app variables. */
function spawnServer(env: ServerEnv) {
  const childEnv: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!APP_VARIABLES.includes(name)) {
      childEnv[name] = value;
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) {
      childEnv[name] = value;
    }
  }

  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: BACK_ROOT,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));

  // `close` (not `exit`) fires once stdout and stderr are flushed: the output is then complete.
  const exited = new Promise<ExitStatus>((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal, output }));
  });
  return { child, exited, output: () => output };
}

/** Starts the API process and resolves once it listens. */
export async function startServer(env: ServerEnv): Promise<RunningServer> {
  const port = await freePort();
  const { child, exited, output } = spawnServer({ ...env, PORT: String(port) });

  const ready = new Promise<void>((resolve) => {
    const onData = () => {
      if (READY_PATTERN.test(output())) {
        child.stdout.off("data", onData);
        resolve();
      }
    };
    child.stdout.on("data", onData);
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), START_TIMEOUT_MS);
  });

  const outcome = await Promise.race([ready.then(() => "ready" as const), exited, timeout]);
  clearTimeout(timer);
  if (outcome !== "ready") {
    child.kill("SIGKILL");
    throw new Error(
      `The API process did not start (${outcome === "timeout" ? "timeout" : `exit ${outcome.code}`}):\n${output()}`,
    );
  }

  return {
    origin: `http://127.0.0.1:${port}`,
    output,
    stop: async (signal = "SIGTERM") => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
        const forceKill = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
        const status = await exited;
        clearTimeout(forceKill);
        return status;
      }
      return exited;
    },
  };
}

/** Runs the API process until it exits by itself, e.g. on an invalid configuration. */
export async function runUntilExit(env: ServerEnv): Promise<ExitStatus> {
  const { child, exited } = spawnServer({ ...env, PORT: String(await freePort()) });
  const forceKill = setTimeout(() => child.kill("SIGKILL"), START_TIMEOUT_MS);
  const status = await exited;
  clearTimeout(forceKill);
  return status;
}
