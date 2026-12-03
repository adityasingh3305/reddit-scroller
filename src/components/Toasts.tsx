import { useCallback, useState } from "react";

export type ToastKind = "info" | "error" | "success";

export interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
}

export function useToasts(): {
  toasts: ToastItem[];
  push: (msg: string, kind?: ToastKind) => void;
} {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const push = useCallback((msg: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 3400);
  }, []);

  return { toasts, push };
}

const DOT: Record<ToastKind, string> = {
  info: "bg-fog-500",
  error: "border-2 border-white bg-transparent",
  success: "bg-white",
};

export function ToastStack({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="pointer-events-none fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-5 z-[95] flex flex-col items-end gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="anim-toast flex h-10 items-center gap-2.5 rounded-lg border border-ink-700 bg-ink-850/95 px-3.5 text-[13px] font-medium text-fog-100 shadow-(--shadow-overlay-sm) backdrop-blur"
        >
          <span className={`h-2.5 w-2.5 rounded-full ${DOT[t.kind]}`} />
          {t.msg}
        </div>
      ))}
    </div>
  );
}
