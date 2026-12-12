import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 可拖动进度/音量条（Pointer Events + setPointerCapture，触控友好）。
 * 拖动中回调 onChange 实时预览时间，松手才回调 onCommit（避免播放器被高频 seek 打断）。
 */
export default function Slider({
    value,
    max,
    onChange,
    onCommit,
    disabled = false,
    height = 4,
    className = "",
}: {
    value: number;
    max: number;
    onChange?: (value: number | null) => void;
    onCommit: (value: number) => void;
    disabled?: boolean;
    height?: number;
    className?: string;
}) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const [dragValue, setDragValue] = useState<number | null>(null);
    const activePointerRef = useRef<number | null>(null);
    const dragValueRef = useRef<number | null>(null);
    const onChangeRef = useRef(onChange);
    const onCommitRef = useRef(onCommit);
    onChangeRef.current = onChange;
    onCommitRef.current = onCommit;

    const posToValue = useCallback(
        (clientX: number) => {
            const el = trackRef.current;
            if (!el || max <= 0) {
                return 0;
            }
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0) {
                return 0;
            }
            const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
            return ratio * max;
        },
        [max],
    );

    const cancelDrag = useCallback(() => {
        if (activePointerRef.current === null) {
            return;
        }
        activePointerRef.current = null;
        dragValueRef.current = null;
        setDragValue(null);
        onChangeRef.current?.(null);
    }, []);

    useEffect(() => {
        if (disabled) {
            cancelDrag();
        }
    }, [disabled, cancelDrag]);

    useEffect(() => () => cancelDrag(), [cancelDrag]);

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (disabled || max <= 0) {
            return;
        }
        if (activePointerRef.current !== null) {
            return;
        }
        e.stopPropagation();
        activePointerRef.current = e.pointerId;
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // ignore unsupported capture
        }
        const next = posToValue(e.clientX);
        dragValueRef.current = next;
        setDragValue(next);
        onChangeRef.current?.(next);
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        const next = posToValue(e.clientX);
        dragValueRef.current = next;
        setDragValue(next);
        onChangeRef.current?.(next);
    };

    const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        const finalVal = posToValue(e.clientX);
        activePointerRef.current = null;
        dragValueRef.current = null;
        setDragValue(null);
        onChangeRef.current?.(null);
        onCommitRef.current(finalVal);
    };

    const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerRef.current !== e.pointerId) {
            return;
        }
        e.stopPropagation();
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        cancelDrag();
    };

    const dragging = dragValue !== null;
    const shown = dragValue ?? value;
    const pct = max > 0 ? Math.min(100, Math.max(0, (shown / max) * 100)) : 0;

    return (
        <div
            ref={rootRef}
            className={`slider${dragging ? " dragging" : ""}${disabled ? " disabled" : ""} ${className}`}
            style={{ height: Math.max(height + 32, 36) }}
            role="slider"
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={Math.round(shown)}
            aria-disabled={disabled}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
        >
            <div className="slider-track" ref={trackRef} style={{ height }}>
                <div className="slider-fill" style={{ width: `${pct}%` }} />
                <div className="slider-thumb" style={{ left: `${pct}%` }} />
            </div>
        </div>
    );
}
