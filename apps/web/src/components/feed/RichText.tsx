"use client";

import { splitCaption } from "@/lib/posts-shared";

export interface RichTextProps {
  text: string;
  onOpenTag?: (tag: string) => void;
  onOpenProfile?: (username: string) => void;
}

/** Caption / comment text with clickable #hashtags and @mentions. */
export function RichText({ text, onOpenTag, onOpenProfile }: RichTextProps) {
  return (
    <>
      {splitCaption(text).map((part, index) => {
        if (part.hashtag && onOpenTag) {
          const tag = part.hashtag;
          return (
            <button
              key={index}
              type="button"
              onClick={() => onOpenTag(tag)}
              className="font-medium text-(--primary) hover:underline"
            >
              {part.text}
            </button>
          );
        }

        if (part.username && onOpenProfile) {
          const username = part.username;
          return (
            <button
              key={index}
              type="button"
              onClick={() => onOpenProfile(username)}
              className="font-medium text-(--primary) hover:underline"
            >
              {part.text}
            </button>
          );
        }

        return <span key={index}>{part.text}</span>;
      })}
    </>
  );
}
