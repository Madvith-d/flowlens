"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AccountCard } from "@/components/layout/account-card";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { useSession } from "@/features/auth/session-provider";

/**
 * Settings (account and session scope). Installations/repositories, graph
 * limits and exclusions are appended in later phases backed by their real
 * API endpoints.
 */
export default function SettingsPage() {
  const { user, logout } = useSession();

  return (
    <PageContainer className="max-w-3xl space-y-8">
      <PageHeader
        title="Settings"
        description="Account, session and FlowLens configuration."
      />

      {user ? <AccountCard user={user} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>GitHub connection</CardTitle>
          <CardDescription>
            Repository installations and disconnection arrive with the GitHub
            integration phase. Disconnecting will never delete existing
            snapshots or reports.
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Session</CardTitle>
          <CardDescription>
            Sign out of FlowLens. You can return any time by signing in with
            GitHub.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <button
            className="text-sm text-destructive underline-offset-4 hover:underline"
            onClick={() => void logout()}
          >
            Sign out now
          </button>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
