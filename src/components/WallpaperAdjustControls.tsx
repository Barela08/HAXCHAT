import { Move, RotateCcw } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import {
  clampWallpaperSetting,
  getWallpaperLayerStyles,
  type ChatWallpaperSetting,
} from '../lib/preferences';

interface WallpaperAdjustControlsProps {
  value: ChatWallpaperSetting;
  onChange: (next: ChatWallpaperSetting) => void;
}

export function WallpaperAdjustControls({ value, onChange }: WallpaperAdjustControlsProps) {
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origPosX: number;
    origPosY: number;
  }>({ active: false, startX: 0, startY: 0, origPosX: 50, origPosY: 50 });

  if (value.presetId === 'default') return null;

  const adj = clampWallpaperSetting(value);
  const { layerStyle, dimOpacity } = getWallpaperLayerStyles(value);
  const isCustom = value.presetId === 'custom' && Boolean(value.customDataUrl);

  const patch = (partial: Partial<ChatWallpaperSetting>) => {
    onChange({ ...value, ...partial });
  };

  const resetAdjustments = () => {
    onChange({
      ...value,
      fit: 'cover',
      zoom: 100,
      posX: 50,
      posY: 50,
      blur: 0,
      dim: isCustom ? 40 : 0,
    });
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPosX: adj.posX,
      origPosY: adj.posY,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    // Invert drag direction so pulling right moves the photo right under the viewport
    const nextX = Math.max(0, Math.min(100, Math.round(dragStateRef.current.origPosX - (dx / Math.max(1, rect.width)) * 100)));
    const nextY = Math.max(0, Math.min(100, Math.round(dragStateRef.current.origPosY - (dy / Math.max(1, rect.height)) * 100)));
    patch({ posX: nextX, posY: nextY });
  };

  const handlePointerUp = () => {
    dragStateRef.current.active = false;
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
          <Move className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          Adjust Wallpaper
        </span>
        <button
          type="button"
          onClick={resetAdjustments}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Reset
        </button>
      </div>

      {/* Live interactive draggable preview */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-36 w-full cursor-grab touch-none select-none overflow-hidden rounded-xl border border-[var(--border)] bg-[#060C09] active:cursor-grabbing"
        aria-label="Drag to reposition wallpaper preview"
      >
        <div className="pointer-events-none absolute inset-0" style={layerStyle} />
        {dimOpacity > 0 && (
          <div
            className="pointer-events-none absolute inset-0 bg-[#060C09]"
            style={{ opacity: dimOpacity }}
          />
        )}
        <div className="pointer-events-none relative z-10 flex h-full flex-col justify-between p-2.5">
          <div className="max-w-[70%] rounded-xl rounded-tl-sm bg-[var(--surface)]/92 px-2.5 py-1.5 text-[10px] text-[var(--text)] shadow">
            Hey! How does this look?
          </div>
          <div className="ml-auto max-w-[70%] rounded-xl rounded-tr-sm bg-[var(--accent)] px-2.5 py-1.5 text-[10px] font-medium text-[var(--accent-fg)] shadow">
            Drag photo to position it nicely ✨
          </div>
        </div>
      </div>

      {/* Fit Mode toggle (Fill vs Fit) */}
      {isCustom && (
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => patch({ fit: 'cover' })}
            className={`min-h-[32px] rounded-lg text-[11px] font-semibold transition ${
              adj.fit === 'cover'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Fill Screen
          </button>
          <button
            type="button"
            onClick={() => patch({ fit: 'contain' })}
            className={`min-h-[32px] rounded-lg text-[11px] font-semibold transition ${
              adj.fit === 'contain'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Fit Full Photo
          </button>
        </div>
      )}

      {/* Sliders */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <SliderRow
          label="Zoom"
          valueLabel={`${Math.round(adj.zoom)}%`}
          min={100}
          max={250}
          step={1}
          value={adj.zoom}
          onChange={(zoom) => patch({ zoom })}
        />
        <SliderRow
          label="Dim Overlay"
          valueLabel={`${Math.round(adj.dim)}%`}
          min={0}
          max={75}
          step={1}
          value={adj.dim}
          onChange={(dim) => patch({ dim })}
        />
        <SliderRow
          label="Horizontal"
          valueLabel={`${Math.round(adj.posX)}%`}
          min={0}
          max={100}
          step={1}
          value={adj.posX}
          onChange={(posX) => patch({ posX })}
        />
        <SliderRow
          label="Vertical"
          valueLabel={`${Math.round(adj.posY)}%`}
          min={0}
          max={100}
          step={1}
          value={adj.posY}
          onChange={(posY) => patch({ posY })}
        />
      </div>
      <SliderRow
        label="Blur"
        valueLabel={`${Math.round(adj.blur)}px`}
        min={0}
        max={16}
        step={1}
        value={adj.blur}
        onChange={(blur) => patch({ blur })}
      />
    </div>
  );
}

function SliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (val: number) => void;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-[var(--text-muted)]">{label}</span>
        <span className="font-mono-tabular font-semibold text-[var(--text)]">{valueLabel}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--surface-2)] accent-[var(--accent)]"
      />
    </label>
  );
}
