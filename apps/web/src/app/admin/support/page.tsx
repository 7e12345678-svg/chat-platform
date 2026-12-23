"use client";

import dynamic from "next/dynamic";

// Browser-only (language + theme come from localStorage).
const AdminSupport = dynamic(() => import("@/components/admin/AdminSupport"), {
  ssr: false,
  loading: () => <div className="h-dvh bg-(--background)" />,
});

export default function AdminSupportPage() {
  return <AdminSupport />;
}
