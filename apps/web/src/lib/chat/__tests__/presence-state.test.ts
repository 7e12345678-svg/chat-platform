import { describe, expect, it } from "vitest";

import { getOnlineUserIds } from "../presence-state";

describe("getOnlineUserIds", () => {
  it("returns users with at least one presence entry", () => {
    expect(
      getOnlineUserIds({
        "user-1": [{ userId: "user-1" }],
        "user-2": [{ userId: "user-2" }, { userId: "user-2" }],
        "user-3": [],
      }),
    ).toEqual(["user-1", "user-2"]);
  });

  it("returns an empty list when nobody is online", () => {
    expect(getOnlineUserIds({})).toEqual([]);
  });
});
