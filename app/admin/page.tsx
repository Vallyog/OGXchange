import type { Metadata } from "next";
import AdminRatesDashboard from "@/app/components/admin-rates-dashboard";

export const metadata: Metadata = {
  title: "Rate management — Ogxchange",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminRatesDashboard />;
}
