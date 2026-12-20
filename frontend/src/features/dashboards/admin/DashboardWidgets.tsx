import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export function CollapsibleList({ children, limit = 3 }: { children: React.ReactNode[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const items = expanded ? children : children.slice(0, limit);
  const hasMore = children.length > limit;

  return (
    <>
      {items}
      {hasMore && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1 text-xs text-primary hover:text-primary-dark font-medium mt-2 transition-colors"
        >
          {expanded ? (
            <><ChevronUp size={14} /> Show less</>
          ) : (
            <><ChevronDown size={14} /> Show all {children.length}</>
          )}
        </button>
      )}
    </>
  );
}


export function MiniBar({ label, value, max = 100, color }: { label: string; value: number; max?: number; color: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-gray-500 w-20 text-right shrink-0 truncate">{label}</span>
      <div className="flex-1 bg-gray-100 rounded-full h-5 overflow-hidden">
        <div
          className="h-full rounded-full flex items-center px-2 transition-all duration-500"
          style={{ width: `${Math.max((value / max) * 100, 4)}%`, background: color }}
        >
          <span className="text-[10px] font-bold text-white whitespace-nowrap">{value}%</span>
        </div>
      </div>
    </div>
  );
}
