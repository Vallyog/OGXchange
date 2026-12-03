import { timingSafeEqual } from "node:crypto";
import { refreshMarketRates } from "@/lib/rates/refresh";

function isAuthorized(request: Request) {
  const expectedSecret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");

  if (!expectedSecret || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const providedSecret = authorization.slice("Bearer ".length);
  const expected = Buffer.from(expectedSecret);
  const provided = Buffer.from(providedSecret);

  return (
    expected.length === provided.length &&
    timingSafeEqual(expected, provided)
  );
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return Response.json(
      { error: "Rate refresh is not configured. Set CRON_SECRET." },
      { status: 503 },
    );
  }

  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return Response.json(await refreshMarketRates());
  } catch (error) {
    console.error("Scheduled rate refresh failed:", error);
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Scheduled rate refresh failed.",
      },
      { status: 502 },
    );
  }
}
