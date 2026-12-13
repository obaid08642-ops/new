"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Image from "next/image";
import care from "./care.module.css";

/**
 * The pregnancy week image, tappable into a fullscreen viewer with pinch zoom, wheel zoom, drag pan while
 * zoomed, double-click toggle and zoom buttons (owner order 2026-12-13: images only, zoom/fullscreen; no 3D,
 * no HTML turntable). The thumbnail keeps the 96 px cover slot; the viewer loads the large CDN master.
 * Labels come from the server page (existing week-image and close strings); the zoom controls are symbols.
 */
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const clampZoom = (scale: number) => (Number.isFinite(scale) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale)) : MIN_ZOOM);

export function WeekImageViewer({ src, alt, closeLabel }: { src: string; alt: string; closeLabel: string }) {
  const [open, setOpen] = useState(false);
  const [scale, setScale] = useState(MIN_ZOOM);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ scale: MIN_ZOOM, distance: 0, x: 0, y: 0, startX: 0, startY: 0 });
  const live = useRef({ scale: MIN_ZOOM, offset: { x: 0, y: 0 } });
  const applyScale = (next: number) => {
    const clamped = clampZoom(next);
    live.current.scale = clamped;
    setScale(clamped);
    if (clamped <= MIN_ZOOM) { live.current.offset = { x: 0, y: 0 }; setOffset({ x: 0, y: 0 }); }
  };
  const reset = () => { applyScale(MIN_ZOOM); pointers.current.clear(); };
  const close = () => { reset(); setOpen(false); };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = { scale: live.current.scale, distance: distance(), x: live.current.offset.x, y: live.current.offset.y, startX: event.clientX, startY: event.clientY };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const now = distance();
      if (gesture.current.distance > 0 && now > 0) applyScale(gesture.current.scale * (now / gesture.current.distance));
    } else if (live.current.scale > MIN_ZOOM) {
      const next = { x: gesture.current.x + (event.clientX - gesture.current.startX), y: gesture.current.y + (event.clientY - gesture.current.startY) };
      live.current.offset = next;
      setOffset(next);
    }
  };
  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    gesture.current.distance = 0;
    gesture.current.scale = live.current.scale;
  };

  return (
    <>
      <button type="button" className={care.weekMediaButton} aria-label={alt} onClick={() => { reset(); setOpen(true); }}>
        <span className={care.weekMedia}>
          <Image src={src} alt={alt} fill sizes="96px" />
        </span>
      </button>
      {open ? (
        <div className={care.weekViewer} role="dialog" aria-modal="true" aria-label={alt}>
          <div
            className={care.weekViewerStage}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
            onWheel={(event) => applyScale(live.current.scale * (event.deltaY < 0 ? 1.1 : 0.9))}
            onDoubleClick={() => applyScale(live.current.scale > MIN_ZOOM ? MIN_ZOOM : 2.5)}
          >
            <Image
              src={src}
              alt={alt}
              width={1024}
              height={1024}
              sizes="100vw"
              className={care.weekViewerImage}
              style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
              draggable={false}
            />
          </div>
          <div className={care.weekViewerBar}>
            <button type="button" className={care.weekViewerButton} aria-label="-" onClick={() => applyScale(live.current.scale / 1.25)}>-</button>
            <button type="button" className={care.weekViewerButton} aria-label="+" onClick={() => applyScale(live.current.scale * 1.25)}>+</button>
            <button type="button" className={care.weekViewerClose} onClick={close}>{closeLabel}</button>
          </div>
        </div>
      ) : null}
    </>
  );
}
