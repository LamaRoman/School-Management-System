import type { Metadata } from "next";
import StaffPasswordLinkPage from "@/features/auth/StaffPasswordLinkPage";

export const metadata: Metadata = {
  title: "Reset staff password",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  return <StaffPasswordLinkPage />;
}
