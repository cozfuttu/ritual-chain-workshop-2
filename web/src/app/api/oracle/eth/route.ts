/**
 * Demo oracle for the workshop market.
 *
 * A TEE executor fetches this over plain HTTP from outside your machine, so it
 * has to be publicly reachable (see the tunnel step in the README). The jq
 * precompile then pulls `.price` out and decodes it as a uint256, which is why
 * the price is reported as a whole-dollar integer and never a float.
 *
 * `DEMO_ORACLE_PRICE` pins the value, which is the only practical way to demo a
 * NO outcome without waiting for the market to move.
 */

// The whole point is a fresh read per request, so opt out of route caching.
export const dynamic = "force-dynamic";

const SPOT_URL = "https://api.coinbase.com/v2/prices/ETH-USD/spot";

type Payload = {
  price: number;
  source: string;
  asOf: string;
};

export async function GET() {
  const pinned = process.env.DEMO_ORACLE_PRICE?.trim();
  if (pinned) {
    const price = Number(pinned);
    if (Number.isFinite(price) && price >= 0) {
      return json({
        price: Math.round(price),
        source: "pinned:DEMO_ORACLE_PRICE",
        asOf: new Date().toISOString(),
      });
    }
  }

  try {
    const res = await fetch(SPOT_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return upstreamFailed(`coinbase returned ${res.status}`);

    const body = (await res.json()) as { data?: { amount?: string } };
    const amount = Number(body?.data?.amount);
    if (!Number.isFinite(amount)) return upstreamFailed("no usable amount field");

    return json({
      price: Math.round(amount),
      source: "coinbase:ETH-USD",
      asOf: new Date().toISOString(),
    });
  } catch (err) {
    return upstreamFailed(err instanceof Error ? err.message : "fetch failed");
  }
}

function json(payload: Payload) {
  return Response.json(payload, {
    headers: { "cache-control": "no-store" },
  });
}

/**
 * Answer 503 rather than inventing a number. The contract treats a non-200 as a
 * failed attempt, retries, and only marks the market Invalid once its booked
 * attempts run out — a made-up price would settle real stakes on a lie.
 */
function upstreamFailed(reason: string) {
  return Response.json(
    { error: "oracle upstream unavailable", reason },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}
