"use client";

import { Menu, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BreadcrumbNav } from "@/components/layout/breadcrumb-nav";
import { useSession } from "@/features/auth/session-provider";

/**
 * Topbar across authenticated pages: the mobile navigation trigger, the
 * route breadcrumb, and the backend connection status. Deliberately minimal —
 * page-level actions live in each page's header.
 */
export function AppTopbar({ onMenuToggle }: { onMenuToggle: () => void }) {
  const { status } = useSession();

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur sm:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="size-9 lg:hidden"
        onClick={onMenuToggle}
        aria-label="Open navigation menu"
      >
        <Menu aria-hidden="true" className="size-5" />
      </Button>

      <BreadcrumbNav />

      <div className="ml-auto flex items-center gap-2">
        {status === "error" ? (
          <Badge variant="warning" aria-label="Backend connection error">
            <TriangleAlert aria-hidden="true" className="size-3.5" />
            Backend unreachable
          </Badge>
        ) : null}
      </div>
    </header>
  );
}
