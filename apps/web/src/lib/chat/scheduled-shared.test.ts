import { describe, expect, it } from "vitest";

import { quickScheduleTimes, scheduleTimeProblem, sortScheduled } from "./scheduled-shared";

const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const minutes = (count: number) => new Date(NOW + count * 60_000).toISOString();
const days = (count: number) => minutes(count * 24 * 60);

describe("scheduleTimeProblem", () => {
  it("in the picker: from a minute ahead to 60 days ahead", () => {
    expect(scheduleTimeProblem(minutes(1), NOW)).toBeNull();
    expect(scheduleTimeProblem(days(60), NOW)).toBeNull();

    expect(scheduleTimeProblem(minutes(0.5), NOW)).toBe("Pick a time at least 1 minute from now");
    expect(scheduleTimeProblem(minutes(-5), NOW)).toBe("Pick a time at least 1 minute from now");
    expect(scheduleTimeProblem(days(61), NOW)).toBe("You can schedule up to 60 days ahead");
    expect(scheduleTimeProblem("soon", NOW)).toBe("Pick a time to send it");
    expect(scheduleTimeProblem(undefined, NOW)).toBe("Pick a time to send it");
  });

  it("on the server: any time still ahead, with a day of room for a phone clock that's off", () => {
    expect(scheduleTimeProblem(minutes(0.5), NOW, true)).toBeNull();
    expect(scheduleTimeProblem(days(60.5), NOW, true)).toBeNull();

    expect(scheduleTimeProblem(minutes(-1), NOW, true)).toBe("Pick a time at least 1 minute from now");
    expect(scheduleTimeProblem(days(62), NOW, true)).toBe("You can schedule up to 60 days ahead");
  });
});

describe("quickScheduleTimes", () => {
  it("offers in an hour, tonight at 8 and tomorrow at 9", () => {
    const now = new Date(2026, 11, 22, 10, 15, 30);

    expect(quickScheduleTimes(now)).toEqual([
      { label: "In 1 hour", at: new Date(2026, 11, 22, 11, 15, 0) },
      { label: "Tonight at 8 PM", at: new Date(2026, 11, 22, 20, 0, 0) },
      { label: "Tomorrow at 9 AM", at: new Date(2026, 11, 23, 9, 0, 0) },
    ]);
  });

  it("leaves out tonight once it's less than an hour away", () => {
    const labels = quickScheduleTimes(new Date(2026, 11, 22, 19, 30)).map((quick) => quick.label);

    expect(labels).toEqual(["In 1 hour", "Tomorrow at 9 AM"]);
  });

  it("goes over the end of a month", () => {
    const [, , tomorrow] = quickScheduleTimes(new Date(2026, 11, 31, 8, 0));

    expect(tomorrow.at).toEqual(new Date(2027, 0, 1, 9, 0, 0));
  });
});

describe("sortScheduled", () => {
  it("puts the next one to go first", () => {
    const item = (id: string, sendAt: string) => ({ id, text: id, sendAt, createdAt: minutes(0) });

    expect(sortScheduled([item("b", minutes(30)), item("c", minutes(10)), item("a", minutes(30))]).map((x) => x.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });
});
