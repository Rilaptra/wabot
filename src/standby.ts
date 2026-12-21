const startedAt = Date.now();
const PORT = Number(process.env.PORT) || 7860;
const HOST = process.env.HOST?.trim() || "0.0.0.0";
const LEASE_INTERVAL_MS = 12_000;

const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
const bridgeSecret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";
const deviceId = process.env.WABOT_DEVICE_ID?.trim() || "hf-standby";
const deviceName = process.env.WABOT_DEVICE_NAME?.trim() || "HF-Spaces-Standby";
const priority = Number(process.env.WABOT_PRIORITY || "10");

let isLeader = false;
let currentEpoch = 0;
let lastLeaseError: string | null = null;
let lastLeaseAt: number | null = null;
let childProc: ReturnType<typeof Bun.spawn> | null = null;
let stopping = false;

function log(msg: string) {
  console.log(`[Standby] ${new Date().toISOString()} ${msg}`);
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/health") {
      return Response.json({
        ok: true,
        mode: "standby",
        configured: Boolean(hubUrl && bridgeSecret),
        deviceId,
        deviceName,
        priority,
        isLeader,
        epoch: currentEpoch,
        wabotRunning: childProc !== null,
        lastLeaseAt,
        lastLeaseError,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
    }
    return new Response("Not Found", { status: 404 });
  },
});

log(`Health server listening on http://${HOST}:${server.port}`);

function startChild(epoch: number) {
  if (childProc) return;
  log(`Starting Wabot child (epoch=${epoch})...`);
  const proc = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: process.cwd(),
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...process.env,
      PORT: "3001",
      HOST: "127.0.0.1",
      WABOT_DEVICE_ID: deviceId,
      WABOT_EPOCH: String(epoch),
      AUTO_UPDATE: "false",
    },
  });
  childProc = proc;
  proc.exited.then((code) => {
    log(`Wabot child exited with code ${code}`);
    if (childProc === proc) {
      childProc = null;
    }
  });
}

async function stopChild(reason: string) {
  const proc = childProc;
  if (!proc) return;
  log(`Stopping Wabot child (${reason})...`);
  try {
    proc.kill("SIGTERM");
  } catch {
    // ignore
  }
  const exited = await Promise.race([
    proc.exited.then(() => true),
    Bun.sleep(8_000).then(() => false),
  ]);
  if (!exited) {
    log("Child did not exit in 8s, sending SIGKILL...");
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
  if (childProc === proc) {
    childProc = null;
  }
}

async function pollLease() {
  if (stopping) return;
  if (!hubUrl || !bridgeSecret) {
    lastLeaseError = "ERZYSH_HUB_URL or WABOT_BRIDGE_SECRET not set";
    return;
  }

  try {
    const res = await fetch(`${hubUrl}/api/wabot/lease`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-ghost-secret": bridgeSecret,
      },
      body: JSON.stringify({ deviceId, deviceName, priority }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      lastLeaseError = `HTTP ${res.status}`;
      return;
    }

    const body = (await res.json()) as {
      ok?: boolean;
      isLeader?: boolean;
      epoch?: number;
    };

    lastLeaseAt = Date.now();
    lastLeaseError = null;
    const nextLeader = Boolean(body.ok && body.isLeader);
    const nextEpoch = Number(body.epoch || 0);

    if (nextLeader) {
      isLeader = true;
      currentEpoch = nextEpoch || currentEpoch;
      if (!childProc) {
        startChild(currentEpoch);
      }
    } else {
      if (isLeader || childProc) {
        log("Lease lost (higher-priority node online). Handing off...");
        await stopChild("lease_lost");
      }
      isLeader = false;
      if (nextEpoch > 0) currentEpoch = nextEpoch;
    }
  } catch (err) {
    lastLeaseError = err instanceof Error ? err.message : String(err);
    log(`Lease poll error: ${lastLeaseError}`);
  }
}

const timer = setInterval(() => {
  void pollLease();
}, LEASE_INTERVAL_MS);

void pollLease();

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  await stopChild(signal);
  server.stop(true);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
