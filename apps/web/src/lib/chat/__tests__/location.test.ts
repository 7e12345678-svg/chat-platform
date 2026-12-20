import { describe, expect, it } from "vitest";

import { formatCoordinates, mapsLink, mapTiles, readLocation, TILE_SIZE } from "../location";

describe("readLocation", () => {
  it("rounds coordinates to ~1 m and accuracy to whole meters", () => {
    expect(readLocation({ lat: 11.556213456, lng: 104.928201999, accuracy: 18.6 })).toEqual({
      lat: 11.55621,
      lng: 104.9282,
      accuracy: 19,
    });
  });

  it("caps a huge accuracy radius and drops a bad one", () => {
    expect(readLocation({ lat: 0, lng: 0, accuracy: 9_000_000 })?.accuracy).toBe(100_000);
    expect(readLocation({ lat: 0, lng: 0, accuracy: -5 })).toEqual({ lat: 0, lng: 0 });
    expect(readLocation({ lat: 0, lng: 0, accuracy: "10" })).toEqual({ lat: 0, lng: 0 });
  });

  it.each([
    null,
    "11,104",
    {},
    { lat: "11", lng: 104 },
    { lat: 90.1, lng: 0 },
    { lat: 0, lng: -180.5 },
    { lat: Number.NaN, lng: 0 },
    { lat: 0, lng: Number.POSITIVE_INFINITY },
  ])("rejects %j", (value) => {
    expect(readLocation(value)).toBeNull();
  });

  it("accepts the edges of the range", () => {
    expect(readLocation({ lat: -90, lng: 180 })).toEqual({ lat: -90, lng: 180 });
  });
});

describe("links and labels", () => {
  it("builds a maps link and a readable label", () => {
    const point = { lat: 11.5562, lng: 104.9282 };

    expect(mapsLink(point)).toBe("https://www.google.com/maps/search/?api=1&query=11.5562,104.9282");
    expect(formatCoordinates(point)).toBe("11.55620, 104.92820");
  });
});

describe("mapTiles", () => {
  it("returns a 3×3 grid with the point inside the middle tile", () => {
    const { tiles, pointLeft, pointTop } = mapTiles({ lat: 11.5562, lng: 104.9282 });

    expect(tiles).toHaveLength(9);
    expect(pointLeft).toBeGreaterThanOrEqual(TILE_SIZE);
    expect(pointLeft).toBeLessThan(2 * TILE_SIZE);
    expect(pointTop).toBeGreaterThanOrEqual(TILE_SIZE);
    expect(pointTop).toBeLessThan(2 * TILE_SIZE);
    expect(tiles[4].url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/15\/\d+\/\d+\.png$/);
  });

  it("puts lat 0 / lng 0 on the corner of the four center tiles", () => {
    const { tiles, pointLeft, pointTop } = mapTiles({ lat: 0, lng: 0 }, 1);

    // Zoom 1 is a 2×2 world: x = y = 1 exactly.
    expect(pointLeft).toBe(TILE_SIZE);
    expect(pointTop).toBe(TILE_SIZE);
    expect(tiles.find((tile) => tile.left === TILE_SIZE && tile.top === TILE_SIZE)?.url).toBe(
      "https://tile.openstreetmap.org/1/1/1.png",
    );
  });

  it("wraps around the date line and skips rows past the poles", () => {
    const { tiles } = mapTiles({ lat: 85, lng: 179.99 }, 2);

    expect(tiles.every((tile) => /\/2\/[0-3]\/[0-3]\.png$/.test(tile.url))).toBe(true);
    expect(tiles.length).toBeLessThan(9);
  });
});
