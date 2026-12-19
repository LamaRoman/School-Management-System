export interface Notice {
  id: string;
  title: string;
  content: string;
  type: string;
  priority: string;
  publishDate: string;
  expiryDate?: string;
  isPinned: boolean;
  grade?: { name: string };
}

export const noticeTypeColors: Record<string, string> = {
  GENERAL: "bg-blue-50 text-blue-700",
  EXAM: "bg-purple-50 text-purple-700",
  EVENT: "bg-emerald-50 text-emerald-700",
  HOLIDAY: "bg-amber-50 text-amber-700",
  FEE: "bg-red-50 text-red-700",
};
