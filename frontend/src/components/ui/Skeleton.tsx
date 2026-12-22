import { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("animate-pulse rounded bg-ink-700", className)} {...props} />;
}

export function SkeletonRow() {
  return (
    <div className="flex items-center gap-4 border-b border-ink-border py-3 px-4">
      <Skeleton className="size-8 rounded-full" />
      <Skeleton className="h-3.5 w-32" />
      <Skeleton className="h-3.5 w-20" />
      <Skeleton className="h-3.5 w-24 ml-auto" />
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-md border border-ink-border bg-ink-800 p-5">
      <Skeleton className="h-4 w-24 mb-3" />
      <Skeleton className="h-9 w-16" />
    </div>
  );
}
