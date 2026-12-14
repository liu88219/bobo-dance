import React, { useRef } from 'react';
import { VideoCrop } from '../types/dance';
import { clampCrop } from '../utils/youtube';

interface CropGestureOverlayProps {
  crop: VideoCrop;
  selected: boolean;
  accentColor: 'butter' | 'caramel';
  label: string;
  onSelect: () => void;
  onChange: (next: VideoCrop) => void;
}

function touchDistance(t1: React.Touch, t2: React.Touch): number {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.hypot(dx, dy);
}

/**
 * Interactive 1-finger pan + 2-finger pinch-to-zoom + desktop drag/wheel overlay
 * used when "🔍 裁切放大模式" is active.
 */
export const CropGestureOverlay: React.FC<CropGestureOverlayProps> = ({
  crop,
  selected,
  accentColor,
  label,
  onSelect,
  onChange,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    pinchDist: number | null;
    startZoom: number;
  } | null>(null);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    onSelect();
    if (e.touches.length === 1) {
      const t = e.touches[0];
      dragRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        startPanX: crop.panX,
        startPanY: crop.panY,
        pinchDist: null,
        startZoom: crop.zoom,
      };
    } else if (e.touches.length >= 2) {
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      dragRef.current = {
        startX: midX,
        startY: midY,
        startPanX: crop.panX,
        startPanY: crop.panY,
        pinchDist: touchDistance(e.touches[0], e.touches[1]),
        startZoom: crop.zoom,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    const el = boxRef.current;
    if (!state || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (e.touches.length >= 2 && state.pinchDist && state.pinchDist > 10) {
      const curDist = touchDistance(e.touches[0], e.touches[1]);
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const nextZoom = state.startZoom * (curDist / state.pinchDist);
      const dxPct = ((midX - state.startX) / rect.width) * 100;
      const dyPct = ((midY - state.startY) / rect.height) * 100;
      onChange(
        clampCrop({
          zoom: nextZoom,
          panX: state.startPanX + dxPct,
          panY: state.startPanY + dyPct,
        })
      );
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      const dxPct = ((t.clientX - state.startX) / rect.width) * 100;
      const dyPct = ((t.clientY - state.startY) / rect.height) * 100;
      onChange(
        clampCrop({
          zoom: crop.zoom,
          panX: state.startPanX + dxPct,
          panY: state.startPanY + dyPct,
        })
      );
    }
  };

  const handleTouchEnd = () => {
    dragRef.current = null;
  };

  // Desktop mouse drag support
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    onSelect();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startPanX: crop.panX,
      startPanY: crop.panY,
      pinchDist: null,
      startZoom: crop.zoom,
    };

    const onMove = (ev: MouseEvent) => {
      const state = dragRef.current;
      const el = boxRef.current;
      if (!state || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dxPct = ((ev.clientX - state.startX) / rect.width) * 100;
      const dyPct = ((ev.clientY - state.startY) / rect.height) * 100;
      onChange(
        clampCrop({
          zoom: state.startZoom,
          panX: state.startPanX + dxPct,
          panY: state.startPanY + dyPct,
        })
      );
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    onSelect();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    onChange(clampCrop({ zoom: crop.zoom + delta, panX: crop.panX, panY: crop.panY }));
  };

  const borderCls =
    accentColor === 'butter'
      ? selected
        ? 'border-butter bg-butter/[0.06]'
        : 'border-butter/40'
      : selected
        ? 'border-caramel bg-caramel/[0.08]'
        : 'border-caramel/40';

  return (
    <div
      ref={boxRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onMouseDown={handleMouseDown}
      onWheel={handleWheel}
      className={`absolute inset-0 z-30 touch-none select-none cursor-grab active:cursor-grabbing border-2 border-dashed rounded-2xl transition ${borderCls}`}
    >
      {/* Subtle center crosshair */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-50">
        <div className="w-6 h-[1.5px] bg-card" />
        <div className="h-6 w-[1.5px] bg-card absolute" />
      </div>

      {/* Bottom helper pill */}
      <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-ink/85 text-card text-[11px] font-bold whitespace-nowrap shadow">
        👆 拖曳移位 · 雙指放大｜{label} {crop.zoom.toFixed(1)}x
      </div>
    </div>
  );
};
