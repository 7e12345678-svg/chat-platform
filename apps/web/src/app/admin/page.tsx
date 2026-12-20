"use client";

import dynamic from "next/dynamic";

// Browser-only (language + theme come from localStorage).
const AdminReports = dynamic(() => import("@/components/admin/AdminReports"), {
  ssr: false,
  loading: () => <div className="h-dvh bg-(--background)" />,
});

export default function AdminPage() {
  return <AdminReports />;
}
