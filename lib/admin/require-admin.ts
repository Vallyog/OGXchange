import "server-only";

import { isActiveAdminProfile } from "@/lib/admin/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function requireAdmin() {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    return {
      ok: false as const,
      status: 503,
      message: "Supabase is not configured for this deployment.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false as const,
      status: 401,
      message: "Sign in with an administrator account to continue.",
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, status")
    .eq("id", user.id)
    .single();

  if (profileError) {
    return {
      ok: false as const,
      status: 403,
      message: "Administrator access is not available for this account.",
    };
  }

  if (!isActiveAdminProfile(profile)) {
    return {
      ok: false as const,
      status: 403,
      message: "Administrator access is not available for this account.",
    };
  }

  return { ok: true as const, supabase, user };
}
