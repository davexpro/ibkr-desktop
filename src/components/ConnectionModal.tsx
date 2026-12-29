import React, { useEffect, useRef, useState } from "react";
import { Server, X } from "lucide-react";
import { getDict } from "../lib/i18n";
import { useTradingStore } from "../store/useTradingStore";

const GATEWAY_PRESETS = [
  { label: "模拟盘 (10.10.66.21)", host: "10.10.66.21", port: 4004 },
  { label: "本地 Paper", host: "127.0.0.1", port: 4002 },
  { label: "本地 Live", host: "127.0.0.1", port: 4001 },
  { label: "TWS Paper", host: "127.0.0.1", port: 7497 },
];

export const ConnectionModal: React.FC = () => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const open = useTradingStore((s) => s.settingsOpen);
  const ibkrConfig = useTradingStore((s) => s.ibkrConfig);
  const connecting = useTradingStore((s) => s.connecting);
  const language = useTradingStore((s) => s.language);
  const setSettingsOpen = useTradingStore((s) => s.setSettingsOpen);
  const connectBroker = useTradingStore((s) => s.connectBroker);

  const t = getDict(language);

  const [host, setHost] = useState(ibkrConfig.host);
  const [port, setPort] = useState(String(ibkrConfig.port));
  const [clientId, setClientId] = useState(String(ibkrConfig.clientId));

  useEffect(() => {
    setHost(ibkrConfig.host);
    setPort(String(ibkrConfig.port));
    setClientId(String(ibkrConfig.clientId));
  }, [ibkrConfig, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setSettingsOpen(false);
    };
    dialog.addEventListener("close", handleClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        pressedOutside = isOutside(e);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!("closedBy" in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [setSettingsOpen]);

  const handleConnectIbkr = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPort = Number.parseInt(port, 10) || 4002;
    const parsedClientId = Number.parseInt(clientId, 10) || 101;
    await connectBroker("ibkr", {
      host: host.trim() || "127.0.0.1",
      port: parsedPort,
      clientId: parsedClientId,
    });
    setSettingsOpen(false);
  };

  const handleSwitchMock = async () => {
    await connectBroker("mock");
    setSettingsOpen(false);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="gateway-modal-title"
      {...({ closedby: "any" } as Record<string, string>)}
      className="w-[430px] rounded-xs shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-[var(--color-gold)]" />
          <h1
            id="gateway-modal-title"
            className="text-[13px] font-semibold text-[var(--text-primary)] m-0"
          >
            {t.gatewayTitle}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          aria-label={t.closeWindow}
          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleConnectIbkr} className="p-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="ib-host" className="text-[11px] text-[var(--text-secondary)]">
            {t.hostLabel}
          </label>
          <input
            id="ib-host"
            type="text"
            autoFocus
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="127.0.0.1"
            className="h-8 px-2.5 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-xs"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="ib-port" className="text-[11px] text-[var(--text-secondary)]">
              {t.portLabel}
            </label>
            <input
              id="ib-port"
              type="number"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="h-8 px-2.5 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-xs"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="ib-client-id" className="text-[11px] text-[var(--text-secondary)]">
              {t.clientIdLabel}
            </label>
            <input
              id="ib-client-id"
              type="number"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="h-8 px-2.5 font-num text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:border-[var(--color-gold)] focus:outline-none rounded-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {GATEWAY_PRESETS.map((p) => (
            <button
              key={`${p.host}:${p.port}`}
              type="button"
              onClick={() => {
                setHost(p.host);
                setPort(String(p.port));
              }}
              className={`flex items-center justify-between px-2.5 py-1.5 border text-[11px] cursor-pointer rounded-xs transition-colors ${
                host === p.host && Number(port) === p.port
                  ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)] text-[var(--color-gold)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="truncate">{p.label}</span>
              <span className="font-num font-bold ml-1">{p.port}</span>
            </button>
          ))}
        </div>

        <p className="text-[11px] text-[var(--text-muted)] leading-relaxed m-0">
          {t.gatewayHint}
        </p>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            disabled={connecting}
            onClick={handleSwitchMock}
            className="h-8 px-3 border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer rounded-xs"
          >
            {t.switchToMock}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="h-8 px-3 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={connecting}
              className="h-8 px-4 bg-[var(--color-gold)] hover:brightness-110 text-[var(--color-gold-ink)] text-[11px] font-bold cursor-pointer disabled:opacity-50 rounded-xs"
            >
              {connecting ? t.connecting : t.saveAndConnect}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
