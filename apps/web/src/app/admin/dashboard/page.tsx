"use client";

import dynamic from "next/dynamic";

// Browser-only (language + theme come from localStorage).
const AdminDashboard = dynamic(() => import("@/components/admin/AdminDashboard"), {
  ssr: false,
  loading: () => <div className="h-dvh bg-(--background)" />,
});

export default function AdminDashboardPage() {
  return <AdminDashboard />;
}
