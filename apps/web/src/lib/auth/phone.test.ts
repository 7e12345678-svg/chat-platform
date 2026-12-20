import { describe, expect, it } from "vitest";

import { maskPhone, normalizePhone } from "./phone";

describe("normalizePhone", () => {
  it.each([
    ["012 345 678", "+85512345678"],
    ["096-123-4567", "+855961234567"],
    ["+855 12 345 678", "+85512345678"],
    ["00855 12 345 678", "+85512345678"],
    ["85512345678", "+85512345678"],
    ["+1 (415) 555-0100", "+14155550100"],
  ])("%s → %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(["", "012", "hello", "+0123456789", "+1234567890123456", null, 12345678])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

it("maskPhone hides the middle", () => {
  expect(maskPhone("+85512345678")).toBe("+855 •••• 678");
});
