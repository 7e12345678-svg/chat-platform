import { describe, expect, it } from "vitest";

import {
  formatFileSize,
  toSafeFileName,
  validateAttachment,
} from "./attachments";

describe("attachments", () => {
  it("accepts images up to 5 MB and files up to 10 MB", () => {
    expect(validateAttachment({ type: "image/png", size: 1000 })).toBeNull();
    expect(validateAttachment({ type: "image/png", size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
    expect(validateAttachment({ type: "application/pdf", size: 9 * 1024 * 1024 })).toBeNull();
    expect(validateAttachment({ type: "application/pdf", size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
  });

  it("rejects unsupported types such as HTML or SVG", () => {
    expect(validateAttachment({ type: "text/html", size: 10 })).toBe("This file type is not supported");
    expect(validateAttachment({ type: "image/svg+xml", size: 10 })).toBe("This file type is not supported");
  });

  it("makes storage-safe file names", () => {
    expect(toSafeFileName("My report (final).pdf")).toBe("My_report_final_.pdf");
    expect(toSafeFileName("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(toSafeFileName("")).toBe("file");
  });

  it("formats sizes", () => {
    expect(formatFileSize(1536 * 1024)).toBe("1.5 MB");
    expect(formatFileSize(10)).toBe("1 KB");
  });
});
