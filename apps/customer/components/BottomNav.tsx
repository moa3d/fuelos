"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, activeTab, tabHref } from "@/lib/nav-rules";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";

type Props = { signedIn?: boolean };

export function BottomNav({ signedIn = false }: Props) {
  const pathname = usePathname();
  const current = activeTab(pathname);
  return (
    <nav
      aria-label="أقسام التطبيق"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border-default bg-surface-card"
    >
      <div className="mx-auto flex max-w-[480px] items-end justify-between px-1 pb-[calc(env(safe-area-inset-bottom)+6px)]">
        {NAV_TABS.map((tab) => {
          const href = tabHref(tab.key, signedIn);
          const active = current === tab.key;
          const isCard = tab.key === "card";

          if (isCard) {
            return (
              <Link
                key={tab.key}
                href={href}
                aria-current={active ? "page" : undefined}
                className="relative -top-4 flex flex-col items-center gap-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-primary"
              >
                <span className="flex h-[58px] w-[58px] items-center justify-center rounded-full bg-brand-primary shadow-lg">
                  <Icon name={tab.icon as IconName} size={28} className="text-white" />
                </span>
                <span className="text-label-11 text-brand-primary">{tab.label}</span>
              </Link>
            );
          }

          return (
            <Link
              key={tab.key}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[52px] flex-1 flex-col items-center justify-end gap-0.5 pb-1 text-label-11 transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary ${active ? "text-brand-primary" : "text-text-secondary"}`}
            >
              <span
                className={`flex h-7 w-11 items-center justify-center rounded-full ${active ? "bg-brand-primary-50" : ""}`}
              >
                <Icon name={tab.icon as IconName} size={20} />
              </span>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
