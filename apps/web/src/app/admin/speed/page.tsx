"use client";

import dynamic from "next/dynamic";

// Browser-only (language + theme come from localStorage).
const AdminSpeed = dynamic(() => import("@/components/admin/AdminSpeed"), {
  ssr: false,
  loading: () => <div className="h-dvh bg-(--background)" />,
});

export default function AdminSpeedPage() {
  return <AdminSpeed />;
}
