/* ============================================================
 * LOCATION MESSAGES
 *
 * A message can carry a point on the map (messages.location):
 * { lat, lng, accuracy? } in degrees / meters. Its `content`
 * holds the preview text, like stickers and GIFs.
 * Safe for the browser (no server imports).
 * ============================================================ */

export interface MessageLocation {
  lat: number;
  lng: number;
  /** GPS accuracy radius in meters, when known. */
  accuracy?: number | null;
}

/** Preview text stored in `content` (chat list, push, replies). */
export const LOCATION_PREVIEW = "📍 Location";

/** Largest accuracy radius worth keeping (meters). */
const MAX_ACCURACY_M = 100_000;

/** Coordinates rounded to ~1 m: enough for a map, not more. */
const round = (value: number) => Math.round(value * 1e5) / 1e5;

/** A valid location from untrusted input (API body, database), or null. */
export function readLocation(value: unknown): MessageLocation | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const raw = value as Record<string, unknown>;
  const { lat, lng, accuracy } = raw;

  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  const location: MessageLocation = { lat: round(lat), lng: round(lng) };

  if (typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0) {
    location.accuracy = Math.round(Math.min(accuracy, MAX_ACCURACY_M));
  }

  return location;
}

/** Open the point in a maps app / site. */
export function mapsLink({ lat, lng }: MessageLocation): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** "11.55621, 104.92820" */
export function formatCoordinates({ lat, lng }: MessageLocation): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/* ---------------- map preview (OpenStreetMap tiles) ---------------- */

export const TILE_SIZE = 256;
export const MAP_ZOOM = 15;

export interface MapTiles {
  /** Tile images to draw, with their position in the grid (px). */
  tiles: { url: string; left: number; top: number }[];
  /** Where the point is inside the grid (px). */
  pointLeft: number;
  pointTop: number;
}

/**
 * A 3×3 block of map tiles around the point (Web Mercator), so a
 * preview of any size up to 512px can be centered on it.
 */
export function mapTiles({ lat, lng }: MessageLocation, zoom = MAP_ZOOM): MapTiles {
  const scale = 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale;

  const tileX = Math.floor(x);
  const tileY = Math.floor(y);
  const tiles: MapTiles["tiles"] = [];

  for (let row = -1; row <= 1; row += 1) {
    for (let column = -1; column <= 1; column += 1) {
      const tx = (((tileX + column) % scale) + scale) % scale;
      const ty = tileY + row;

      if (ty < 0 || ty >= scale) continue;

      tiles.push({
        url: `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`,
        left: (column + 1) * TILE_SIZE,
        top: (row + 1) * TILE_SIZE,
      });
    }
  }

  return {
    tiles,
    pointLeft: (x - tileX + 1) * TILE_SIZE,
    pointTop: (y - tileY + 1) * TILE_SIZE,
  };
}
