"use client";
import { useState, useCallback, useRef, useEffect, useId } from "react";
import { AlertTriangle, Trash2, AlertCircle } from "lucide-react";

type Variant = "danger" | "warning" | "info";

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: Variant;
  /** For irreversible actions: the confirm button stays disabled until this is typed (any letter case). */
  typeToConfirm?: string;
}

interface DialogState extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

// ─── Singleton event bus ──────────────────────────────────
type Listener = (state: DialogState | null) => void;
let _listener: Listener | null = null;

function emit(state: DialogState | null) {
  _listener?.(state);
}

// ─── Hook — call this in any component ───────────────────
export function useConfirm() {
  return useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      emit({ ...options, resolve });
    });
  }, []);
}

// ─── Dialog mount — add once to root layout ──────────────
export function ConfirmDialogMount() {
  const typedInputId = useId();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [typed, setTyped] = useState("");
  const confirmRef = useRef<HTMLButtonElement>(null);
  const typedRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    _listener = (nextDialog) => {
      setTyped("");
      setDialog(nextDialog);
    };
    return () => { _listener = null; };
  }, []);

  // Focus confirm button when dialog opens
  useEffect(() => {
    if (!dialog) return;
    const timer = setTimeout(() => (dialog.typeToConfirm ? typedRef.current : confirmRef.current)?.focus(), 50);
    return () => clearTimeout(timer);
  }, [dialog]);

  // Close on Escape
  useEffect(() => {
    if (!dialog) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") { dialog.resolve(false); setDialog(null); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [dialog]);

  if (!dialog) return null;

  const variant = dialog.variant ?? "danger";

  const variantStyles = {
    danger: {
      icon: <Trash2 size={20} className="text-red-600" />,
      iconBg: "bg-red-50",
      confirmBtn: "bg-red-600 hover:bg-red-700 text-white",
    },
    warning: {
      icon: <AlertTriangle size={20} className="text-amber-600" />,
      iconBg: "bg-amber-50",
      confirmBtn: "bg-amber-600 hover:bg-amber-700 text-white",
    },
    info: {
      icon: <AlertCircle size={20} className="text-teal-700" />,
      iconBg: "bg-teal-50",
      confirmBtn: "bg-teal-700 hover:bg-teal-800 text-white focus-visible:outline-teal-700",
    },
  }[variant];

  const unlocked = !dialog.typeToConfirm || typed.trim().toLowerCase() === dialog.typeToConfirm.toLowerCase();
  const handleConfirm = () => { if (!unlocked) return; dialog.resolve(true); setDialog(null); };
  const handleCancel = () => { dialog.resolve(false); setDialog(null); };

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) handleCancel(); }}
    >
      {/* Overlay */}
      <div className="absolute inset-0 bg-black/30" />

      {/* Dialog */}
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-sm p-6 animate-in fade-in zoom-in-95 duration-150">
        {/* Icon + Title */}
        <div className="flex items-start gap-4 mb-3">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${variantStyles.iconBg}`}>
            {variantStyles.icon}
          </div>
          <div>
            <h3 className="font-semibold text-gray-900 text-base leading-tight">{dialog.title}</h3>
            <p className="text-sm text-gray-500 mt-1 leading-relaxed whitespace-pre-line">{dialog.message}</p>
          </div>
        </div>

        {dialog.typeToConfirm && (
          <div className="mt-4">
            <label htmlFor={typedInputId} className="text-xs text-gray-600">
              Type <span className="font-mono font-semibold text-red-600">{dialog.typeToConfirm}</span> to confirm
            </label>
            <input
              id={typedInputId}
              ref={typedRef}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleConfirm(); }}
              className="input mt-1 w-full"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}

        {/* Actions */}
        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={handleCancel}
            className="px-4 py-2 text-sm font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            onClick={handleConfirm}
            disabled={!unlocked}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${variantStyles.confirmBtn}`}
          >
            {dialog.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
