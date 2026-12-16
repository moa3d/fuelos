"use client";
// Everything behind sign-in (C3 onward): checks the session, then provides CustomerContext.
import * as Sentry from "@sentry/nextjs";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BottomNav } from "@/components/BottomNav";
import { identifyCustomer } from "@/lib/analytics-client";
import { customerAccess } from "@/lib/customer-access";
import { needsName } from "@/lib/name-rules";
import { supabase } from "@/lib/supabase";
import { CustomerContext } from "./customer-context";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; userId: string; name: string | null };

export default function PrivateLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    customerAccess().then((a) => {
      if (a.kind === "customer") {
        if (needsName(a.name)) {
          router.replace("/name?next=" + encodeURIComponent(pathname));
          return;
        }
        identifyCustomer(a.userId);
        Sentry.setUser({ id: a.userId });
        setState({ status: "ready", userId: a.userId, name: a.name });
      } else if (a.kind === "signed-out") {
        router.replace("/login");
      } else {
        setState({ status: "error" });
      }
    }, () => setState({ status: "error" }));
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") router.replace("/login");
    });
    return () => data.subscription.unsubscribe();
  }, [router, pathname]);

  if (state.status === "loading") {
    return <div aria-busy className="mx-auto max-w-[480px] p-4"><span className="block h-40 animate-pulse rounded-lg bg-surface-muted" /></div>;
  }
  if (state.status === "error") {
    return <p className="mx-auto max-w-[480px] p-4 text-center text-body-regular-14 text-text-secondary">تعذّر التحقق من حسابك — أعد فتح الصفحة.</p>;
  }
  return (
    <CustomerContext.Provider value={{ userId: state.userId, name: state.name }}>
      <div className="pb-32">{children}</div>
      <BottomNav signedIn />
    </CustomerContext.Provider>
  );
}
