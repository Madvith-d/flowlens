"use client";

import { AppShell } from "@/components/layout/app-shell";
import { RequireAuth } from "@/features/auth/require-auth";

/**
 * Layout for all authenticated screens. Any page inside this group is
 * guarded: unauthenticated visitors are redirected to /login, loading and
 * backend-unavailable states render inside the shell. Every page renders
 * through the same sidebar + topbar shell.
 */
export default function ProtectedLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <AppShell>
      <RequireAuth>{children}</RequireAuth>
    </AppShell>
  );
}
