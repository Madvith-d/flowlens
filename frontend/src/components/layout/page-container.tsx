import { cn } from "@/lib/utils";

/**
 * Consistent content container for authenticated pages: centered, bounded to
 * 1440px, with standard page padding. `variant="full"` keeps the padding but
 * drops the max width for the wide graph workspace.
 */
export function PageContainer({
  children,
  variant = "default",
  className,
}: {
  children: React.ReactNode;
  variant?: "default" | "full";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
        variant === "default" && "max-w-[1440px]",
        className
      )}
    >
      {children}
    </div>
  );
}
