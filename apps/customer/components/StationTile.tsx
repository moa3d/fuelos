"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import type { TilePriceState } from "@/lib/tile-rules";

export type TileRow = {
  id: string;
  label: string;
  color: string;
  state: TilePriceState;
  price: string | null;
};

type Props = {
  name: string;
  href: string;
  open: ReactNode;
  closed: boolean;
  meta: string | null;
  offer: boolean;
  rows: TileRow[];
};

export function StationTile({ name, href, open, closed, meta, offer, rows }: Props) {
  return (
    <Link
      href={href}
      className={`relative flex min-h-[180px] flex-col overflow-hidden rounded-[20px] border border-border-default p-3 shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary ${closed ? "bg-surface-muted" : "bg-surface-card"}`}
    >
      {/* «عرض» corner ribbon */}
      {offer && (
        <span className="absolute start-0 top-3 rounded-e-full bg-status-warning px-2 py-0.5 text-label-11 font-bold text-white">
          عرض
        </span>
      )}

      {/* Open badge */}
      <div className={offer ? "mt-5" : ""}>{open}</div>

      {/* Station name */}
      <p className={`mt-1 truncate text-heading-h3-16 ${closed ? "text-text-muted" : "text-text-primary"}`}>
        {name}
      </p>

      {/* Meta: distance + crowd */}
      {meta && (
        <p className="mt-0.5 text-label-11 text-text-secondary">{meta}</p>
      )}

      {/* Price rows */}
      <div className="mt-2 flex flex-col gap-0.5 border-t border-dashed border-border-default pt-2">
        {rows.map((row) => (
          <div key={row.id} className="flex items-center gap-1.5">
            {/* Colour mark */}
            <span
              className="h-2 w-2 shrink-0 rounded-sm"
              style={{ backgroundColor: row.color }}
            />
            {/* Fuel label */}
            <span className={`flex-1 truncate text-label-11 ${closed ? "text-text-muted" : "text-text-secondary"}`}>
              {row.label}
            </span>
            {/* Price cell */}
            {row.state === "price" && (
              <span className={`shrink-0 text-[15px] font-bold leading-none ${closed ? "text-text-muted" : "text-text-primary"}`}>
                {row.price}
              </span>
            )}
            {row.state === "limited" && (
              <span className="shrink-0 text-[15px] font-bold leading-none text-text-primary">
                {row.price}{" "}
                <span className="text-[10px] font-normal text-status-warning-700">قليل</span>
              </span>
            )}
            {row.state === "out" && (
              <span className="shrink-0 text-label-11 text-text-muted">نفد</span>
            )}
            {row.state === "none" && (
              <span className="shrink-0 text-label-11 text-text-muted">—</span>
            )}
          </div>
        ))}
      </div>
    </Link>
  );
}
