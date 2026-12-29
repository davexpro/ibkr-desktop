import React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useTradingStore } from "../store/useTradingStore";

export const ToastStack: React.FC = () => {
  const toasts = useTradingStore((s) => s.toasts);
  const dismissToast = useTradingStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-12 right-4 z-50 flex flex-col gap-2.5 w-[364px] max-w-[calc(100vw-32px)]"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const accent =
          t.level === "success"
            ? "border-l-[var(--color-up)]"
            : t.level === "error"
              ? "border-l-[var(--color-down)]"
              : t.level === "warn"
                ? "border-l-[var(--color-gold)]"
                : "border-l-[var(--color-accent)]";

        const Icon =
          t.level === "success"
            ? CheckCircle2
            : t.level === "error" || t.level === "warn"
              ? AlertCircle
              : Info;

        const iconColor =
          t.level === "success"
            ? "text-[var(--color-up)]"
            : t.level === "error"
              ? "text-[var(--color-down)]"
              : t.level === "warn"
                ? "text-[var(--color-gold)]"
                : "text-[var(--color-accent)]";

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-3 border border-[var(--border-strong)] border-l-[3px] ${accent} bg-[var(--bg-panel)] px-4 py-3 shadow-2xl rounded-[8px]`}
          >
            <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <div className="font-num text-[12px] font-semibold text-[var(--text-primary)] leading-snug">
                {t.title}
              </div>
              {t.detail && (
                <div className="text-[12px] text-[var(--text-secondary)] break-words leading-relaxed mt-1">
                  {t.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
