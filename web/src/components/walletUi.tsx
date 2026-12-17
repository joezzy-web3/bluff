"use client";

import { ChevronLeft } from "lucide-react";

// Shared pieces of the wallet screens, so every screen has the same frame, buttons and rows.

export const line = "border-chalk/15";
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function Frame({
  header,
  children,
  nav,
}: {
  header: React.ReactNode;
  children: React.ReactNode;
  nav?: React.ReactNode;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-void px-3 py-6">
      <div className="flex min-h-[780px] w-full max-w-[400px] flex-col overflow-hidden rounded-[34px] border-[1.5px] border-chalk/15 bg-void-2 shadow-[0_40px_80px_rgba(0,0,0,.5)]">
        <div className="flex flex-1 flex-col gap-6 p-5">
          {header}
          {children}
        </div>
        {nav}
      </div>
    </main>
  );
}

export function Pill({ children, onClick, title }: { children: React.ReactNode; onClick?: () => void; title?: string }) {
  const cls = `flex items-center gap-2 rounded-full border ${line} px-3 py-1.5 text-xs`;
  return onClick ? (
    <button type="button" onClick={onClick} title={title} className={`${cls} hover:border-chalk/40`}>
      {children}
    </button>
  ) : (
    <span className={cls}>{children}</span>
  );
}

export function SubHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  return (
    <div className="flex items-center justify-between">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className={`grid size-9 place-items-center rounded-full border ${line} hover:border-chalk/40`}
        >
          <ChevronLeft className="size-[18px]" aria-hidden="true" />
        </button>
      ) : (
        <span className="size-9" />
      )}
      <span className="text-[17px] font-semibold">{title}</span>
      <span className="size-9" />
    </div>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  ghost,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  ghost?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-2xl py-4 text-base font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
        ghost ? `border-[1.5px] ${line} text-chalk hover:border-chalk/40` : "bg-chalk text-void hover:brightness-95"
      }`}
    >
      {children}
    </button>
  );
}

export function Row({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className={`flex items-start justify-between gap-4 border-b ${line} py-3.5`}>
      <span className="text-sm text-dim">{k}</span>
      <span className="flex flex-col items-end gap-1 text-right text-sm font-medium">
        {v}
        {sub && <span className="font-mono text-[11px] text-dim">{sub}</span>}
      </span>
    </div>
  );
}

