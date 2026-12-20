"use client";

import Link from "next/link";
import { ArrowLeft, Lock } from "lucide-react";

import { t } from "@/lib/i18n";

/** What everyone else sees on the /admin pages. */
export function AdminsOnly() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-(--background) p-6 text-center text-(--text-primary)">
      <Lock aria-hidden="true" size={40} className="text-(--text-muted)" />
      <h1 className="text-lg font-semibold">{t("Admins only")}</h1>
      <p className="text-sm text-(--text-muted)">{t("Your account doesn't have access to this page.")}</p>
      <Link href="/" className="inline-flex items-center gap-1 text-sm text-(--primary) hover:underline">
        <ArrowLeft aria-hidden="true" size={16} /> {t("Back to chats")}
      </Link>
    </main>
  );
}
