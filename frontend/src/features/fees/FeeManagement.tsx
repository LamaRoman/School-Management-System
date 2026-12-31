"use client";

import { useState } from "react";
import useSWR from "swr";
import { useAuth } from "@/hooks/useAuth";
import { useSchoolSubscription } from "@/hooks/useSchoolSubscription";
import { canRead, canWrite } from "@/features/subscriptions/subscriptionTypes";
import { useGrades, useExamTypes } from "@/hooks/useReferenceData";
import SentFeeNotices from "./SentFeeNotices";
import { CategoriesTab } from "./CategoriesTab";
import { StructureTab } from "./StructureTab";
import { IndividualFeesTab } from "./IndividualFeesTab";
import { DiscountsTab } from "./DiscountsTab";
import { CollectionTab } from "./CollectionTab";
import type { FeeCategory } from "./feeTypes";

type Tab = "notices" | "categories" | "structure" | "individual" | "collection" | "discounts";

export function FeeManagement({ initialStudentId = null }: { initialStudentId?: string | null }) {
  const { user } = useAuth();
  const { data: subscription } = useSchoolSubscription();
  const canOperateFees = subscription?.plan === "BASIC" && user?.role === "ADMIN" ||
    user?.role === "ACCOUNTANT" && canWrite(subscription, "ACCOUNTANT");
  const readOnly = !canOperateFees || !canWrite(subscription, "BASIC_FEES");
  const showAdvanced = canRead(subscription, "ADVANCED_FEES");
  const advancedReadOnly = readOnly || !canWrite(subscription, "ADVANCED_FEES");
  const [selectedTab, setTab] = useState<Tab>(() => user?.role === "ACCOUNTANT" || initialStudentId ? "collection" : "categories");
  const tab = selectedTab === "notices" && !showAdvanced ? "categories" : selectedTab;
  const { activeYear, grades, loading: loadingGrades } = useGrades();
  const { examTypes, loading: loadingExamTypes } = useExamTypes();
  const { data: categoriesData, isLoading: loadingCategories, mutate: reloadCategories } =
    useSWR<FeeCategory[]>("/fees/categories");
  const categories = categoriesData ?? [];
  const loading = loadingGrades || loadingExamTypes || loadingCategories;

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-display font-bold text-primary">Fee Management</h1>
        <p className="text-sm text-gray-500 mt-1">Categories, structure, individual fees, scholarships, and collection</p>
      </div>
      <div className="flex gap-1 mb-6 border-b overflow-x-auto">
        {([{ key: "categories", label: "Fee Categories" }, { key: "structure", label: "Fee Structure" }, { key: "individual", label: "Individual Fees" }, { key: "discounts", label: "Scholarships" }, { key: "collection", label: "Fee Collection" }, { key: "notices", label: "Sent Fee Notices" }] as { key: Tab; label: string }[]).filter(t => t.key !== "notices" || showAdvanced).map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`px-4 py-2 text-sm font-medium border-b-2 transition-all whitespace-nowrap shrink-0 ${tab === t.key ? "border-primary text-primary" : "border-transparent text-gray-500 hover:text-primary"}`}>{t.label}</button>
        ))}
      </div>
      {tab === "categories" && <CategoriesTab categories={categories} reloadCategories={reloadCategories} readOnly={readOnly} />}
      {tab === "structure" && activeYear && <StructureTab key={activeYear.id} activeYear={activeYear} categories={categories} grades={grades} examTypes={examTypes} readOnly={readOnly} />}
      {tab === "individual" && activeYear && <IndividualFeesTab activeYear={activeYear} categories={categories} grades={grades} readOnly={readOnly} />}
      {tab === "discounts" && activeYear && <DiscountsTab activeYear={activeYear} grades={grades} readOnly={readOnly} />}
      {tab === "notices" && showAdvanced && activeYear && <SentFeeNotices key={activeYear.id} year={activeYear.id} />}
      {tab === "collection" && activeYear && <CollectionTab key={activeYear.id} activeYear={activeYear} grades={grades} initialStudentId={initialStudentId} readOnly={readOnly} canIssueNotices={!advancedReadOnly} canSendNotices={!advancedReadOnly && canWrite(subscription, "PARENT_PORTAL")} canUseCredit={user?.role === "ACCOUNTANT" && !readOnly && canWrite(subscription, "ACCOUNTING")} canIssueStock={user?.role === "ACCOUNTANT" && !readOnly && canWrite(subscription, "INVENTORY") && canWrite(subscription, "ACCOUNTING")} />}
    </div>
  );
}
