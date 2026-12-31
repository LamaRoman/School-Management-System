"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, canWrite } from "@/features/subscriptions/subscriptionTypes";
import { AccountingNavigation, type Navigation } from "./AccountingNavigation";
import { AccountingOverview } from "./AccountingOverview";
import { ChartOfAccounts } from "./ChartOfAccounts";
import { InventoryWorkspace } from "./InventoryWorkspace";
import { Bills } from "./Bills";
import { AccountingReports } from "./reports/AccountingReports";
import { FeeRecognition } from "./FeeRecognition";
import { BankReconciliation } from "./BankReconciliation";
import { DayBook } from "./vouchers/DayBook";
import { VoucherForm } from "./vouchers/VoucherForm";
import type { Ledger } from "./ledgers";

export default function AccountingWorkspace() {
  const { user } = useAuth();
  const { data: subscription } = useSchoolSubscription();
  const readOnly = user?.role !== "ACCOUNTANT" || !canWrite(subscription, "ACCOUNTING") || !canWrite(subscription, "ACCOUNTANT");
  const [navigation, setNavigation] = useState<Navigation>({ view: "overview" });
  const view = readOnly && navigation.view === "voucher" ? "overview" : navigation.view;
  const [statementLedger, setStatementLedger] = useState("");
  const { mutate } = useSWRConfig();
  const ledgers = useSWR<Ledger[]>(view === "overview" || view === "journals" || view === "reconciliation" || view === "feeRecognition" || view === "bills" ? null : "/accounting/ledgers");
  function openStatement(id: string) {
    setStatementLedger(id);
    setNavigation({ view: "reports", report: "ledger" });
  }

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 py-5 sm:px-6 xl:px-8">
      <h1 className="font-display text-3xl font-bold tracking-tight text-primary">Accounting</h1>
      <AccountingNavigation view={view} readOnly={readOnly} onNavigate={setNavigation} />
      {view === "overview" ? <AccountingOverview onNavigate={setNavigation} onStatement={openStatement} readOnly={readOnly} inventoryReadable={canRead(subscription, "INVENTORY")} />
        : view === "stock" || view === "purchases" || view === "sales"
        ? <InventoryWorkspace key={view} view={view} readOnly={readOnly} ledgers={ledgers.data ?? []} />
        : view === "journals" ? <DayBook />
        : view === "reconciliation" ? <BankReconciliation readOnly={readOnly} />
        : view === "feeRecognition" ? <FeeRecognition />
        : view === "bills" ? <Bills initialSide={navigation.view === "bills" ? navigation.billsSide : undefined} />
        : view === "reports" ? <AccountingReports ledgers={ledgers.data ?? []} ledgerId={statementLedger} onLedgerChange={setStatementLedger}
          initialReport={navigation.view === "reports" ? navigation.report : undefined} />
        : ledgers.error ? (
        <p role="alert" className="card p-4 text-sm text-red-700">Could not load the chart of accounts. <button onClick={() => void ledgers.mutate()} className="underline">Retry</button></p>
      ) : !ledgers.data ? <p role="status" className="card p-4 text-sm text-slate-600">Loading ledgers…</p>
        : view === "chart" ? <ChartOfAccounts ledgers={ledgers.data} readOnly={readOnly} onChange={ledgers.mutate} onStatement={openStatement} />
        : <VoucherForm initialKind={"voucherKind" in navigation ? navigation.voucherKind : undefined}
          billWiseEnabled={canWrite(subscription, "INVENTORY")}
          ledgers={ledgers.data.filter(ledger => !ledger.managedByStock)} onPost={() => {
            void ledgers.mutate();
            void mutate(key => typeof key === "string" && (key.startsWith("/accounting/journals") || key.startsWith("/accounting/day-book") || key.startsWith("/accounting/ledger-statement") || key.startsWith("/accounting/financial-statements") || key.startsWith("/inventory/documents") || key.startsWith("/accounting/bills")));
          }} />}
    </main>
  );
}
