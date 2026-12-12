import { getRollingISTDates } from '../shared/contracts';

const BASE_URL = (process.env.LOAD_TEST_URL || 'http://localhost:3000').replace(/\/$/, '');

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Number(sorted[idx].toFixed(2));
}

async function timedFetch(url: string, init?: RequestInit) {
  const t0 = performance.now();
  const res = await fetch(url, init);
  const ms = performance.now() - t0;
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, ms, body };
}

async function runReadBenchmark(label: string, path: string, concurrency: number) {
  const start = performance.now();
  const results = await Promise.all(
    Array.from({ length: concurrency }, () => timedFetch(`${BASE_URL}${path}`))
  );
  const totalSec = (performance.now() - start) / 1000;
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const errors = results.filter((r) => r.status >= 400).length;
  return {
    label,
    requests: concurrency,
    rps: Number((concurrency / Math.max(totalSec, 0.001)).toFixed(1)),
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    p99Ms: percentile(latencies, 0.99),
    errorRate: `${((errors / concurrency) * 100).toFixed(1)}%`,
    passed: errors === 0,
  };
}

async function main() {
  console.log(`\n[bookie Load Test Suite] Target: ${BASE_URL}\n`);

  const healthBefore = await timedFetch(`${BASE_URL}/api/health`);
  if (healthBefore.status !== 200) {
    console.error('Server health check failed:', healthBefore.status);
    process.exit(1);
  }
  const healthData = healthBefore.body as { mode: string };
  if (healthData.mode !== 'demo') {
    console.error('Load test requires Demo Mode (mode=demo). Current mode:', healthData.mode);
    process.exit(1);
  }

  const dates = getRollingISTDates(7);
  const targetDate = dates[dates.length - 1];
  const groundId = 'ground-indiranagar';

  // 1. 100 Concurrent Reads (Cold vs Warm)
  const coldGrounds = await runReadBenchmark('GET /api/grounds (cold)', '/api/grounds', 100);
  const warmGrounds = await runReadBenchmark('GET /api/grounds (warm)', '/api/grounds', 100);
  const coldSlots = await runReadBenchmark(
    'GET /api/grounds/:id/slots (cold)',
    `/api/grounds/${groundId}/slots?dateIST=${targetDate}`,
    100
  );
  const warmSlots = await runReadBenchmark(
    'GET /api/grounds/:id/slots (warm)',
    `/api/grounds/${groundId}/slots?dateIST=${targetDate}`,
    100
  );

  const healthAfterReads = await timedFetch(`${BASE_URL}/api/health`);
  const cacheStats = (
    healthAfterReads.body as { cacheStats?: { hits: number; misses: number; hitRate: number } }
  )?.cacheStats;

  // 2. 25 Simultaneous Distinct-User Holds on 1 Slot -> Expect 1x 201 + 24x 409
  const slotId = `${targetDate}_2000`;
  const runId = Date.now();
  const raceStart = performance.now();
  const raceResults = await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      timedFetch(`${BASE_URL}/api/bookings/hold`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer demo:load-race-${runId}-${i + 1}:user`,
        },
        body: JSON.stringify({
          groundId,
          dateIST: targetDate,
          slotIds: [slotId],
          sport: 'Football',
          isOpenMatch: false,
          maxPlayers: 6,
        }),
      })
    )
  );
  const raceMs = Number((performance.now() - raceStart).toFixed(1));
  const winners = raceResults.filter((r) => r.status === 201);
  const conflicts = raceResults.filter((r) => r.status === 409);
  const racePass = winners.length === 1 && conflicts.length === 24;

  // Release winning hold so subsequent runs stay clean
  if (winners[0]?.body && typeof (winners[0].body as { booking?: { id?: string } }).booking?.id === 'string') {
    const winBookingId = (winners[0].body as { booking: { id: string } }).booking.id;
    await timedFetch(`${BASE_URL}/api/bookings/${winBookingId}/cancel`, {
      method: 'POST',
      headers: { Authorization: 'Bearer demo:admin-demo-1:admin' },
    });
  }

  // 3. Validation (400) & Single-User Burst Rate-Limit (429)
  const badPayload = await timedFetch(`${BASE_URL}/api/bookings/hold`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer demo:load-validator-${runId}:user`,
    },
    body: JSON.stringify({ groundId: '', dateIST: 'bad-date', slotIds: [] }),
  });
  const validationPass = badPayload.status === 400;

  const burstToken = `Bearer demo:load-burst-${runId}:user`;
  const burstResults = await Promise.all(
    Array.from({ length: 20 }, () =>
      timedFetch(`${BASE_URL}/api/grounds/${groundId}/condition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: burstToken,
        },
        body: JSON.stringify({ status: 'playable' }),
      })
    )
  );
  const rateLimitedCount = burstResults.filter((r) => r.status === 429).length;
  const rateLimitPass = rateLimitedCount > 0;

  console.table([
    coldGrounds,
    warmGrounds,
    coldSlots,
    warmSlots,
  ]);

  console.log('\nCache Stats after reads:', cacheStats);

  const summary = [
    {
      Test: '100x Concurrent Reads (0% error)',
      Result:
        coldGrounds.passed && warmGrounds.passed && coldSlots.passed && warmSlots.passed
          ? 'PASS'
          : 'FAIL',
      Details: `Cache hit rate: ${cacheStats?.hitRate ?? 0}%`,
    },
    {
      Test: '25-User Race Condition (1x 201 + 24x 409)',
      Result: racePass ? 'PASS' : 'FAIL',
      Details: `201=${winners.length}, 409=${conflicts.length}, elapsed=${raceMs}ms`,
    },
    {
      Test: 'Zod Payload Validation (400)',
      Result: validationPass ? 'PASS' : 'FAIL',
      Details: `HTTP ${badPayload.status}`,
    },
    {
      Test: 'Single-User Burst Rate Limit (429)',
      Result: rateLimitPass ? 'PASS' : 'FAIL',
      Details: `429 responses=${rateLimitedCount}/20`,
    },
  ];

  console.table(summary);

  const allPassed = summary.every((s) => s.Result === 'PASS');
  if (!allPassed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Load test crashed:', err);
  process.exit(1);
});
