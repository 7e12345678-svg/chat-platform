/** One per row; different lengths, like names. Enough to fill a phone. */
const NAMES = ["w-24", "w-32", "w-20", "w-28", "w-36", "w-24", "w-28", "w-20", "w-32", "w-24", "w-28", "w-20"];

/** Where the chats will be, in the size of the real rows, while they load. */
export function ChatRowsOutline() {
  return (
    <ul aria-hidden="true" className="animate-pulse space-y-1">
      {NAMES.map((name, index) => (
        <li key={index} className="flex items-center gap-3 p-2.5">
          <span className="h-10 w-10 shrink-0 rounded-full bg-(--surface-active)" />
          <span className="min-w-0 flex-1 space-y-2">
            <span className={`block h-3 max-w-full rounded bg-(--surface-active) ${name}`} />
            <span className="block h-2.5 w-3/4 rounded bg-(--surface-hover)" />
          </span>
        </li>
      ))}
    </ul>
  );
}
