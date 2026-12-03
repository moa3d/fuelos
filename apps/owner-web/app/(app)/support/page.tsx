"use client";
// صفحة الدعم — يفتح المستخدم تذكرة دعم ويرى تذاكر محطته.
import { formatDay } from "@fuelos/core";
import { AlertBanner, Button, Input, StatusBadge } from "@fuelos/ui";
import { useEffect, useState } from "react";
import { PRIORITY_LABEL, STATUS_LABEL, type TicketPriority, type TicketStatus } from "@/lib/support-rules";
import { loadTickets, submitTicket, type TicketRow } from "@/lib/support-data";
import { useOffice } from "../office-context";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; rows: TicketRow[] };
type Submit = { status: "idle" } | { status: "sending" } | { status: "success" } | { status: "error"; message: string };

const PRIORITIES: TicketPriority[] = ["low", "medium", "high"];

const STATUS_TONE: Record<TicketStatus, "warning" | "info" | "success"> = {
  open: "warning",
  in_progress: "info",
  resolved: "success",
};

const PRIORITY_TONE: Record<TicketPriority, "neutral" | "warning" | "danger"> = {
  low: "neutral",
  medium: "warning",
  high: "danger",
};

export default function SupportPage() {
  const { current, userId } = useOffice();
  const stationId = current.stationId;

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);

  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [submit, setSubmit] = useState<Submit>({ status: "idle" });

  useEffect(() => {
    let alive = true;
    loadTickets(stationId).then(
      (rows) => { if (alive) setLoad({ status: "ready", rows }); },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [stationId, tick]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim()) return;
    setSubmit({ status: "sending" });
    const result = await submitTicket(stationId, userId, subject.trim(), priority);
    if (result.ok) {
      setSubject("");
      setPriority("medium");
      setSubmit({ status: "success" });
      setTick((t) => t + 1);
    } else {
      setSubmit({ status: "error", message: result.message });
    }
  }

  const rows = load.status === "ready" ? load.rows : [];
  const sending = submit.status === "sending";

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <h1 className="text-heading-h2-20">الدعم الفني</h1>

      {/* نموذج فتح تذكرة */}
      <section className="rounded-xl border border-border-default bg-surface-primary p-6 shadow-sm">
        <h2 className="mb-4 text-heading-h3-16">فتح تذكرة جديدة</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Input
              label="موضوع التذكرة"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="اكتب موضوع مشكلتك أو استفسارك..."
              required
              disabled={sending}
            />
          </div>

          <div>
            <p className="mb-2 text-label-11 text-text-secondary">الأولوية</p>
            <div className="flex gap-3">
              {PRIORITIES.map((p) => (
                <label key={p} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="priority"
                    value={p}
                    checked={priority === p}
                    onChange={() => setPriority(p)}
                    disabled={sending}
                    className="accent-brand-action"
                  />
                  <span className="text-body-regular-14">{PRIORITY_LABEL[p]}</span>
                </label>
              ))}
            </div>
          </div>

          {submit.status === "success" && (
            <AlertBanner tone="success" title="تم إرسال التذكرة بنجاح">
              سيتواصل معك فريق الدعم قريباً.
            </AlertBanner>
          )}
          {submit.status === "error" && (
            <AlertBanner tone="danger" title="تعذّر إرسال التذكرة">
              {submit.message}
            </AlertBanner>
          )}

          <Button type="submit" disabled={sending || !subject.trim()}>
            {sending ? "جارٍ الإرسال…" : "إرسال"}
          </Button>
        </form>
      </section>

      {/* قائمة التذاكر */}
      <section>
        <h2 className="mb-4 text-heading-h3-16">تذاكر محطتك</h2>

        {load.status === "loading" && (
          <div className="space-y-3" aria-busy>
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-surface-muted" />
            ))}
          </div>
        )}

        {load.status === "error" && (
          <AlertBanner
            tone="danger"
            title="تعذّر تحميل التذاكر"
            action={<Button variant="secondary" onClick={() => setTick((t) => t + 1)}>إعادة المحاولة</Button>}
          >
            تحقق من الاتصال ثم حاول مرة أخرى.
          </AlertBanner>
        )}

        {load.status === "ready" && rows.length === 0 && (
          <p className="text-body-regular-14 text-text-secondary">لا توجد تذاكر بعد.</p>
        )}

        {load.status === "ready" && rows.length > 0 && (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-4 rounded-lg border border-border-default bg-surface-primary px-4 py-3">
                <span className="text-label-11 text-text-secondary tabular-nums">#{r.number}</span>
                <span className="flex-1 truncate text-body-regular-14">{r.subject}</span>
                <StatusBadge tone={PRIORITY_TONE[r.priority]}>{PRIORITY_LABEL[r.priority]}</StatusBadge>
                <StatusBadge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusBadge>
                <span className="text-body-small-12 text-text-secondary">{formatDay(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
