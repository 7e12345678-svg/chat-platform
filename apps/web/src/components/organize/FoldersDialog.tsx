"use client";

import { useState } from "react";
import { Folder } from "lucide-react";

import type { ChatFolder } from "@/lib/chat/organize";
import { t } from "@/lib/i18n";

export interface FoldersDialogProps {
  open: boolean;
  folders: ChatFolder[];
  onClose: () => void;
  /** Each resolves to an error message or null. */
  onCreate: (name: string) => Promise<string | null>;
  onRename: (folderId: string, name: string) => Promise<string | null>;
  onDelete: (folderId: string) => Promise<string | null>;
}

const SUGGESTIONS = ["Personal", "Work", "Family", "Friends"];

export function FoldersDialog(props: FoldersDialogProps) {
  if (!props.open) {
    return null;
  }

  return <FoldersDialogContent {...props} />;
}

function FoldersDialogContent({ folders, onClose, onCreate, onRename, onDelete }: FoldersDialogProps) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const failure = await action();
    setBusy(false);
    setError(failure);
    return !failure;
  };

  const create = async (value: string) => {
    if (!value.trim()) return;
    if (await run(() => onCreate(value.trim()))) setName("");
  };

  const unusedSuggestions = SUGGESTIONS.map((item) => t(item)).filter(
    (item) => !folders.some((folder) => folder.name.toLowerCase() === item.toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Chat folders")}
        className="w-full max-w-sm space-y-4 rounded-2xl border border-(--border) bg-(--surface) p-5 shadow-2xl"
      >
        <div>
          <h2 className="text-base font-semibold text-(--text-primary)">{t("Chat folders")}</h2>
          <p className="mt-1 text-xs text-(--text-muted)">
            {t("Folders are private. Add a chat with its ⋯ menu.")}
          </p>
        </div>

        <ul className="space-y-1">
          {folders.length === 0 && <li className="text-sm text-(--text-muted)">{t("No folders yet")}</li>}

          {folders.map((folder) => (
            <li key={folder.id} className="flex items-center gap-2 rounded-lg bg-(--background) px-3 py-2">
              {editing?.id === folder.id ? (
                <form
                  className="flex flex-1 items-center gap-2"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (await run(() => onRename(folder.id, editing.name))) setEditing(null);
                  }}
                >
                  <input
                    autoFocus
                    value={editing.name}
                    maxLength={30}
                    aria-label={t("Folder name")}
                    onChange={(event) => setEditing({ id: folder.id, name: event.target.value })}
                    className="h-8 min-w-0 flex-1 rounded-md border border-(--border) bg-(--surface) px-2 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
                  />
                  <button type="submit" disabled={busy} className="text-sm text-(--primary)">
                    {t("Save")}
                  </button>
                </form>
              ) : (
                <>
                  <Folder aria-hidden="true" size={16} className="shrink-0 text-(--text-muted)" />
                  <span className="flex-1 truncate text-sm text-(--text-primary)">{folder.name}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing({ id: folder.id, name: folder.name })}
                    className="text-xs text-(--text-secondary) hover:text-(--text-primary)"
                  >
                    {t("Rename")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t("Delete folder \"{name}\"? Its chats are kept.", { name: folder.name }))) {
                        void run(() => onDelete(folder.id));
                      }
                    }}
                    className="text-xs text-red-400 hover:underline"
                  >
                    {t("Delete")}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>

        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void create(name);
          }}
        >
          <input
            value={name}
            maxLength={30}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("New folder name")}
            aria-label={t("New folder name")}
            className="h-10 min-w-0 flex-1 rounded-lg border border-(--border) bg-(--background) px-3 text-sm text-(--text-primary) outline-none focus:border-(--primary)"
          />
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-lg bg-(--primary) px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {t("Add")}
          </button>
        </form>

        {unusedSuggestions.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {unusedSuggestions.map((item) => (
              <button
                key={item}
                type="button"
                disabled={busy}
                onClick={() => void create(item)}
                className="rounded-full border border-(--border) px-3 py-1 text-xs text-(--text-secondary) hover:bg-(--surface-hover)"
              >
                + {item}
              </button>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-(--text-secondary) hover:bg-(--surface-hover)"
          >
            {t("Done")}
          </button>
        </div>
      </div>
    </div>
  );
}
