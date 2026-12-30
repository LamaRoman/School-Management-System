import type { Metadata } from "next";
import StaffPasswordLinkPage from "@/features/auth/StaffPasswordLinkPage";

export const metadata: Metadata = {
  title: "Set up your staff account",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function StaffAccountSetupPage() {
  return <StaffPasswordLinkPage setup />;
}
