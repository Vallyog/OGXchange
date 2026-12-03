export function isActiveAdminProfile(
  profile: { role: string; status: string } | null,
) {
  return profile?.role === "admin" && profile.status === "active";
}
