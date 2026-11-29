"use client";

import { useRouter } from "next/navigation";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSession } from "@/features/auth/session-provider";
import { LogoutButton } from "@/features/auth/components/logout-button";
import { cn } from "@/lib/utils";

/**
 * Account dropdown (avatar trigger). In the collapsed sidebar only the
 * avatar shows; the dropdown always identifies the signed-in GitHub account
 * and offers Settings and sign-out.
 */
export function UserMenu({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { user } = useSession();
  const router = useRouter();

  if (!user) return null;

  const initials = user.github_login?.slice(0, 2) ?? "?";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${user.github_login}`}
        title={collapsed ? `@${user.github_login}` : undefined}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          collapsed && "nav-tooltip justify-center px-0 py-1.5"
        )}
        data-tip={collapsed ? `@${user.github_login}` : undefined}
      >
        <Avatar className="size-6">
          {user.avatar_url ? <AvatarImage src={user.avatar_url} alt="" /> : null}
          <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>
        </Avatar>
        {!collapsed ? (
          <span className="truncate text-muted-foreground">@{user.github_login}</span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={collapsed ? "center" : "start"} side="top">
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium">@{user.github_login}</p>
          <p className="text-xs text-muted-foreground">Signed in with GitHub</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            onNavigate?.();
            router.push("/settings");
          }}
        >
          Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <div className="w-full">
            <LogoutButton variant="ghost" />
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
