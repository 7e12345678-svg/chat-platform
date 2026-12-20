"use client";

import { useEffect, useRef, useState } from "react";
import { Crop, Highlighter, Palette, RotateCw, SlidersHorizontal, Type, type LucideIcon } from "lucide-react";

import { t } from "@/lib/i18n";
import {
  applyFilterSteps,
  ASPECT_CHOICES,
  aspectRatio,
  cropRect,
  cssFilter,
  editSteps,
  FILTER_PRESETS,
  MAX_ZOOM,
  NO_ADJUSTMENTS,
  outputSize,
  TEXT_COLORS,
  TEXT_PLACE_RATIO,
  TEXT_SIZE_RATIO,
  type Adjustments,
  type AspectChoice,
  type CropState,
  type Rect,
  type TextOverlay,
} from "@/lib/image-edit";

/* ============================================================
 * PHOTO EDITOR
 *
 * Crop (with aspect presets, zoom and 90° turns), filters, light
 * adjustments and a text caption on the photo. Done saves a new
 * JPEG (at most 2048 px on its long side) in place of the file.
 * ============================================================ */

export interface PhotoEditorProps {
  file: File;
  /** Crop frame to start with (stories: 9:16 feels natural, but any works). */
  initialAspect?: AspectChoice;
  onCancel: () => void;
  onDone: (file: File) => void;
}

type Tab = "crop" | "filters" | "adjust" | "text";

const MAX_SOURCE_SIDE = 4096;
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";

const NO_TEXT: TextOverlay = { text: "", color: TEXT_COLORS[0], size: "medium", place: "bottom", background: false };

/** Decode the photo (EXIF rotation applied) into a canvas. */
async function loadSource(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);

  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();

    const scale = Math.min(1, MAX_SOURCE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The source turned 90° clockwise. */
function rotateClockwise(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.height;
  canvas.height = source.width;
  const context = canvas.getContext("2d")!;
  context.translate(canvas.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(source, 0, 0);
  return canvas;
}

/** Wrap text to lines at most `maxWidth` wide. */
function wrapLines(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];

  for (const paragraph of text.split("\n")) {
    let line = "";

    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;

      if (line && context.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }

    lines.push(line);
  }

  return lines;
}

/** Draw the text overlay the same way the preview shows it. */
export function drawTextOverlay(context: CanvasRenderingContext2D, overlay: TextOverlay, width: number, height: number) {
  const text = overlay.text.trim();
  if (!text) return;

  const fontSize = width * TEXT_SIZE_RATIO[overlay.size];
  const lineHeight = fontSize * 1.25;
  context.font = `700 ${fontSize}px ${FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";

  const lines = wrapLines(context, text, width * 0.9 - fontSize * 0.8);
  const blockHeight = lines.length * lineHeight;
  const centerY = height * TEXT_PLACE_RATIO[overlay.place];
  const top = centerY - blockHeight / 2;

  if (overlay.background) {
    const textWidth = Math.max(...lines.map((line) => context.measureText(line).width));
    const padX = fontSize * 0.4;
    const padY = fontSize * 0.2;
    context.fillStyle = "rgba(0, 0, 0, 0.55)";
    context.beginPath();
    context.roundRect(width / 2 - textWidth / 2 - padX, top - padY, textWidth + padX * 2, blockHeight + padY * 2, fontSize * 0.3);
    context.fill();
  } else {
    context.shadowColor = "rgba(0, 0, 0, 0.6)";
    context.shadowBlur = fontSize * 0.15;
  }

  context.fillStyle = overlay.color;
  lines.forEach((line, index) => context.fillText(line, width / 2, top + lineHeight * (index + 0.5)));
  context.shadowColor = "transparent";
}

export function PhotoEditor({ file, initialAspect = "original", onCancel, onDone }: PhotoEditorProps) {
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>("crop");
  const [aspect, setAspect] = useState<AspectChoice>(initialAspect);
  const [crop, setCrop] = useState<CropState>({ zoom: 1, cx: 0, cy: 0 });
  const [preset, setPreset] = useState("none");
  const [adjust, setAdjust] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [overlay, setOverlay] = useState<TextOverlay>(NO_TEXT);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [saving, setSaving] = useState(false);

  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);

  // Decode the photo once.
  useEffect(() => {
    let cancelled = false;

    loadSource(file)
      .then((canvas) => {
        if (cancelled) return;

        const small = document.createElement("canvas");
        const scale = 160 / Math.max(canvas.width, canvas.height);
        small.width = Math.max(1, Math.round(canvas.width * scale));
        small.height = Math.max(1, Math.round(canvas.height * scale));
        small.getContext("2d")!.drawImage(canvas, 0, 0, small.width, small.height);

        setSource(canvas);
        setThumbnail(small.toDataURL("image/jpeg", 0.8));
        setCrop({ zoom: 1, cx: canvas.width / 2, cy: canvas.height / 2 });
      })
      .catch((error) => {
        console.error("Could not open the photo:", error);
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [file]);

  // Size of the preview area.
  useEffect(() => {
    const area = areaRef.current;
    if (!area || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(([entry]) =>
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, saving]);

  const ratio = source ? aspectRatio(aspect, source.width, source.height) : 1;
  const rect: Rect | null = source ? cropRect(source.width, source.height, ratio, crop) : null;
  const [frameWidth, frameHeight] =
    box.width / Math.max(1, box.height) > ratio ? [box.height * ratio, box.height] : [box.width, box.width / ratio];
  const steps = editSteps(preset, adjust);

  // Draw the crop into the preview canvas (redrawn only when a number changes).
  const cropX = rect?.x ?? 0;
  const cropY = rect?.y ?? 0;
  const cropWidth = rect?.width ?? 0;
  const cropHeight = rect?.height ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source || cropWidth <= 0 || cropHeight <= 0 || frameWidth < 1) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(frameWidth * dpr);
    canvas.height = Math.round(frameHeight * dpr);
    canvas.getContext("2d")?.drawImage(source, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
  }, [source, cropX, cropY, cropWidth, cropHeight, frameWidth, frameHeight]);

  const resetCrop = (canvas: HTMLCanvasElement) => setCrop({ zoom: 1, cx: canvas.width / 2, cy: canvas.height / 2 });

  /** Keep the stored center inside the photo. */
  const moveCrop = (next: CropState) => {
    if (!source) return;
    const clamped = cropRect(source.width, source.height, ratio, next);
    setCrop({ zoom: next.zoom, cx: clamped.x + clamped.width / 2, cy: clamped.y + clamped.height / 2 });
  };

  const save = async () => {
    if (!source || !rect) return;

    setSaving(true);

    const size = outputSize(rect);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d")!;

    // JPEG has no transparency.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, size.width, size.height);

    if (steps.length > 0) {
      const pixels = context.getImageData(0, 0, size.width, size.height);
      applyFilterSteps(pixels.data, steps);
      context.putImageData(pixels, 0, 0);
    }

    drawTextOverlay(context, overlay, size.width, size.height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    setSaving(false);

    if (!blob) {
      setFailed(true);
      return;
    }

    const name = `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`;
    onDone(new File([blob], name, { type: "image/jpeg", lastModified: Date.now() }));
  };

  const tabs: { id: Tab; label: string; Icon: LucideIcon }[] = [
    { id: "crop", label: t("Crop"), Icon: Crop },
    { id: "filters", label: t("Filters"), Icon: Palette },
    { id: "adjust", label: t("Adjust"), Icon: SlidersHorizontal },
    { id: "text", label: t("Text"), Icon: Type },
  ];

  const chip = (active: boolean) =>
    [
      "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium",
      active ? "bg-(--primary) text-white" : "bg-white/10 text-white hover:bg-white/20",
    ].join(" ");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Edit photo")}
      className="fixed inset-0 z-80 flex flex-col bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white"
    >
      <header className="flex shrink-0 items-center justify-between px-3 py-2">
        <button type="button" onClick={onCancel} disabled={saving} className="rounded-lg px-3 py-1.5 text-sm hover:bg-white/10">
          {t("Cancel")}
        </button>
        <h2 className="text-sm font-semibold">{t("Edit photo")}</h2>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!source || saving}
          className="rounded-lg bg-(--primary) px-4 py-1.5 text-sm font-semibold disabled:opacity-50"
        >
          {saving ? t("Saving…") : t("Done")}
        </button>
      </header>

      <div ref={areaRef} className="relative mx-3 min-h-0 flex-1">
        {failed ? (
          <p role="alert" className="absolute inset-0 flex items-center justify-center text-sm text-white/80">
            {t("Could not open this photo")}
          </p>
        ) : !source ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <div aria-label={t("Loading")} className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          </div>
        ) : (
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden"
            style={{ width: frameWidth, height: frameHeight, containerType: "inline-size" }}
          >
            <canvas
              ref={canvasRef}
              aria-label={t("Photo preview")}
              className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
              style={{ filter: cssFilter(steps) }}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { x: event.clientX, y: event.clientY, cx: crop.cx, cy: crop.cy };
              }}
              onPointerMove={(event) => {
                if (!drag.current || !rect) return;
                const scale = rect.width / Math.max(1, frameWidth);
                moveCrop({
                  zoom: crop.zoom,
                  cx: drag.current.cx - (event.clientX - drag.current.x) * scale,
                  cy: drag.current.cy - (event.clientY - drag.current.y) * scale,
                });
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onWheel={(event) =>
                moveCrop({ ...crop, zoom: Math.min(MAX_ZOOM, Math.max(1, crop.zoom * (event.deltaY < 0 ? 1.1 : 0.9))) })
              }
            />
            {overlay.text.trim() && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 max-w-[90%] -translate-x-1/2 -translate-y-1/2 whitespace-pre-wrap break-words text-center font-bold"
                style={{
                  top: `${TEXT_PLACE_RATIO[overlay.place] * 100}%`,
                  color: overlay.color,
                  fontFamily: FONT,
                  fontSize: `${TEXT_SIZE_RATIO[overlay.size] * 100}cqw`,
                  lineHeight: 1.25,
                  padding: overlay.background ? "0.2em 0.4em" : undefined,
                  borderRadius: "0.3em",
                  background: overlay.background ? "rgba(0,0,0,0.55)" : undefined,
                  textShadow: overlay.background ? undefined : "0 0 0.15em rgba(0,0,0,0.6)",
                }}
              >
                {overlay.text.trim()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tools */}
      <div className="shrink-0 space-y-3 px-3 pb-3 pt-3">
        <div className="min-h-[5.5rem]">
          {tab === "crop" && (
            <div className="space-y-3">
              <div className="flex gap-2 overflow-x-auto">
                {ASPECT_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    aria-pressed={aspect === choice}
                    onClick={() => {
                      setAspect(choice);
                      if (source) resetCrop(source);
                    }}
                    className={chip(aspect === choice)}
                  >
                    {choice === "original" ? t("Original") : choice}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    if (!source) return;
                    const turned = rotateClockwise(source);
                    setSource(turned);
                    resetCrop(turned);
                  }}
                  className={chip(false)}
                >
                  <RotateCw aria-hidden="true" size={14} /> {t("Rotate")}
                </button>
              </div>
              <label className="flex items-center gap-3 text-xs text-white/80">
                {t("Zoom")}
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={crop.zoom}
                  onChange={(event) => moveCrop({ ...crop, zoom: Number(event.target.value) })}
                  className="flex-1 accent-(--primary)"
                />
              </label>
            </div>
          )}

          {tab === "filters" && (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {FILTER_PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={preset === item.id}
                  onClick={() => setPreset(item.id)}
                  className="flex shrink-0 flex-col items-center gap-1 text-[11px]"
                >
                  <span
                    className={[
                      "block h-16 w-16 overflow-hidden rounded-lg border-2",
                      preset === item.id ? "border-(--primary)" : "border-transparent",
                    ].join(" ")}
                  >
                    {thumbnail && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumbnail} alt="" className="h-full w-full object-cover" style={{ filter: cssFilter(item.steps) }} />
                    )}
                  </span>
                  {t(item.label)}
                </button>
              ))}
            </div>
          )}

          {tab === "adjust" && (
            <div className="space-y-2">
              {(
                [
                  ["brightness", "Brightness"],
                  ["contrast", "Contrast"],
                  ["saturation", "Saturation"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-3 text-xs text-white/80">
                  <span className="w-20 shrink-0">{t(label)}</span>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={adjust[key]}
                    onChange={(event) => setAdjust({ ...adjust, [key]: Number(event.target.value) })}
                    className="flex-1 accent-(--primary)"
                  />
                  <span className="w-8 text-right tabular-nums">{adjust[key]}</span>
                </label>
              ))}
            </div>
          )}

          {tab === "text" && (
            <div className="space-y-2">
              <textarea
                value={overlay.text}
                onChange={(event) => setOverlay({ ...overlay, text: event.target.value.slice(0, 200) })}
                placeholder={t("Add text to the photo")}
                aria-label={t("Text on the photo")}
                rows={2}
                className="w-full resize-none rounded-lg bg-white/10 px-3 py-2 text-sm text-white outline-none placeholder:text-white/50"
              />
              <div className="flex flex-wrap items-center gap-2">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={t("Text color {color}", { color })}
                    aria-pressed={overlay.color === color}
                    onClick={() => setOverlay({ ...overlay, color })}
                    className={[
                      "h-6 w-6 rounded-full border-2",
                      overlay.color === color ? "border-(--primary)" : "border-white/40",
                    ].join(" ")}
                    style={{ background: color }}
                  />
                ))}
                <span className="mx-1 h-5 w-px bg-white/20" />
                {(["small", "medium", "large"] as const).map((size) => (
                  <button key={size} type="button" aria-pressed={overlay.size === size} onClick={() => setOverlay({ ...overlay, size })} className={chip(overlay.size === size)}>
                    {size === "small" ? "A" : size === "medium" ? "A+" : "A++"}
                  </button>
                ))}
                {(["top", "middle", "bottom"] as const).map((place) => (
                  <button
                    key={place}
                    type="button"
                    aria-pressed={overlay.place === place}
                    onClick={() => setOverlay({ ...overlay, place })}
                    className={chip(overlay.place === place)}
                  >
                    {place === "top" ? t("Top") : place === "middle" ? t("Middle") : t("Bottom")}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={overlay.background}
                  onClick={() => setOverlay({ ...overlay, background: !overlay.background })}
                  className={chip(overlay.background)}
                >
                  <Highlighter aria-hidden="true" size={14} /> {t("Background")}
                </button>
              </div>
            </div>
          )}
        </div>

        <div role="tablist" aria-label={t("Editing tools")} className="flex justify-around border-t border-white/10 pt-2">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={[
                "flex flex-col items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium",
                tab === item.id ? "text-(--primary)" : "text-white/70",
              ].join(" ")}
            >
              <item.Icon aria-hidden="true" size={20} />
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
