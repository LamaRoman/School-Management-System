export interface ReceiptParties {
  studentName: string;
  receivedFrom: string | null;
}

export function FeeReceiptParties({ parties }: { parties: ReceiptParties }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-normal text-slate-600">
      <span>Student <strong className="font-medium text-primary">{parties.studentName}</strong></span>
      <span>Received from <strong className="font-medium text-primary">{parties.receivedFrom || "Not recorded"}</strong></span>
    </span>
  );
}
