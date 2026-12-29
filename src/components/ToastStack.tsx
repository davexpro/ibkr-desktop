import React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useTradingStore } from "../store/useTradingStore";

export const ToastStack: React.FC = () => {
  const toasts = useTradingStore((s) => s.toasts);
  const dismissToast = useTradingStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-3 right-3 z-50 flex flex-col gap-2 w-[320px]"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const accent =
          t.level === "success"
            ? "border-l-[var(--color-up)]"
            : t.level === "error"
              ? "border-l-[var(--color-down)]"
              : t.level === "warn"
                ? "border-l-[var(--color-amber)]"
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
                ? "text-[var(--color-amber)]"
                : "text-[var(--color-accent)]";

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2 border border-[var(--border-strong)] border-l-2 ${accent} bg-[var(--bg-panel)] px-3 py-2 shadow-xl rounded-xs`}
          >
            <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <div className="font-num text-[11px] font-semibold text-[var(--text-primary)] truncate">
                {t.title}
              </div>
              {t.detail && (
                <div className="text-[11px] text-[var(--text-secondary)] break-words mt-0.5">
                  {t.detail}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
