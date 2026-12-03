import { refreshMarketRates } from "@/lib/rates/refresh";
import { requireAdmin } from "@/lib/admin/require-admin";

export async function POST() {
  const admin = await requireAdmin();
  if (!admin.ok) {
    return Response.json({ error: admin.message }, { status: admin.status });
  }

  try {
    return Response.json(await refreshMarketRates());
  } catch (error) {
    console.error("Admin-triggered rate refresh failed:", error);
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Rate refresh could not be completed.",
      },
      { status: 502 },
    );
  }
}
