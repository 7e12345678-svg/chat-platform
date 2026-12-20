"use client";

import { ExternalLink, MapPin } from "lucide-react";

import { t } from "@/lib/i18n";
import { formatCoordinates, mapsLink, mapTiles, type MessageLocation } from "@/lib/chat/location";

/* ============================================================
 * LOCATION CARD
 *
 * Map preview (OpenStreetMap tiles) centered on a shared point,
 * with a link to open it in a maps app. Used in chat bubbles
 * and in the "send location" preview.
 * ============================================================ */

interface LocationCardProps {
  location: MessageLocation;
  /** Inside my own (colored) bubble. */
  isMine?: boolean;
  width?: number;
  height?: number;
}

export function LocationMap({ location, width = 240, height = 140 }: Omit<LocationCardProps, "isMine">) {
  const { tiles, pointLeft, pointTop } = mapTiles(location);

  return (
    <div
      className="relative overflow-hidden rounded-xl bg-(--surface-hover)"
      style={{ width, height }}
      role="img"
      aria-label={t("Map at {place}", { place: formatCoordinates(location) })}
    >
      <div className="absolute" style={{ left: width / 2 - pointLeft, top: height / 2 - pointTop }}>
        {tiles.map((tile) => (
          // Map tiles: plain images, positioned in a grid.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={tile.url}
            src={tile.url}
            alt=""
            width={256}
            height={256}
            loading="lazy"
            draggable={false}
            className="absolute max-w-none select-none"
            style={{ left: tile.left, top: tile.top }}
          />
        ))}
      </div>

      <MapPin
        aria-hidden="true"
        size={32}
        strokeWidth={2.2}
        className="absolute -translate-x-1/2 -translate-y-full fill-red-500 text-white drop-shadow-md"
        style={{ left: width / 2, top: height / 2 }}
      />

      <span className="absolute bottom-0 right-0 rounded-tl bg-white/80 px-1 text-[9px] text-black/70">
        © OpenStreetMap
      </span>
    </div>
  );
}

export function LocationCard({ location, isMine = false, width = 240, height = 140 }: LocationCardProps) {
  return (
    <div className="space-y-1.5" style={{ width }}>
      <a href={mapsLink(location)} target="_blank" rel="noopener noreferrer" className="block">
        <LocationMap location={location} width={width} height={height} />
      </a>

      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-sm font-medium">
            <MapPin aria-hidden="true" size={14} />
            {t("Location")}
          </p>
          <p className={["truncate text-[11px]", isMine ? "text-white/70" : "text-(--text-muted)"].join(" ")}>
            {formatCoordinates(location)}
            {location.accuracy ? ` · ±${location.accuracy} m` : ""}
          </p>
        </div>
        <a
          href={mapsLink(location)}
          target="_blank"
          rel="noopener noreferrer"
          className={[
            "flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium",
            isMine ? "bg-white/20 text-white hover:bg-white/30" : "bg-(--surface-hover) text-(--text-primary) hover:brightness-110",
          ].join(" ")}
        >
          <ExternalLink aria-hidden="true" size={12} />
          {t("Open in Maps")}
        </a>
      </div>
    </div>
  );
}
