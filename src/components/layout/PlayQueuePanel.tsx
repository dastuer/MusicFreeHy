import { useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import {
    TrackPlayerSingleton,
    usePlayList,
    useCurrentMusic,
    useRepeatMode,
    useMusicState,
} from "@/core/trackPlayer";
import type { MusicRepeatMode } from "@/core/trackPlayer";
import { openConfirm, queueOpenAtom, showToast } from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";
import { useListSearch } from "@/hooks/useListSearch";
import {
    IconRepeatOff,
    IconShuffle,
    IconRepeatSingle,
    IconPlaying,
    IconTrash,
    IconClose,
    IconSearch,
    IconDragHandle,
} from "@/components/base/Icons";
import Spinner from "@/components/base/Spinner";

const MODE_LABEL: Record<MusicRepeatMode, string> = {
    off: "顺序播放",
    queue: "随机播放",
    single: "单曲循环",
};

interface IDragState {
    from: number;
    target: number;
    dy: number;
    rowH: number;
    settling?: boolean;
}

interface IDragRaw {
    from: number;
    startY: number;
    startScrollTop: number;
    lastClientY: number;
    rowH: number;
    pointerId: number;
}

const CLOSE_MS = 180;
const DROP_SETTLE_MS = 180;

export default function PlayQueuePanel() {
    const open = useAtomValue(queueOpenAtom);
    const setOpen = useSetAtom(queueOpenAtom);
    const playList = usePlayList();
    const currentMusic = useCurrentMusic();
    const repeatMode = useRepeatMode();
    const musicState = useMusicState();
    const search = useListSearch(playList);

    const [visible, setVisible] = useState(open);
    const [closing, setClosing] = useState(false);
    const [drag, setDrag] = useState<IDragState | null>(null);

    const dragRawRef = useRef<IDragRaw | null>(null);
    const settleTimerRef = useRef<number | null>(null);
    const pendingDropRef = useRef<{ from: number; to: number } | null>(null);
    const suppressRowClickRef = useRef(false);
    const suppressTimerRef = useRef<number | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const autoScrollRafRef = useRef<number | null>(null);
    const closeTimerRef = useRef<number | null>(null);
    const visibleRef = useRef(visible);
    visibleRef.current = visible;

    const clearAutoScroll = () => {
        if (autoScrollRafRef.current !== null) {
            cancelAnimationFrame(autoScrollRafRef.current);
            autoScrollRafRef.current = null;
        }
    };

    const flushPendingDrop = () => {
        if (settleTimerRef.current !== null) {
            window.clearTimeout(settleTimerRef.current);
            settleTimerRef.current = null;
        }
        const pending = pendingDropRef.current;
        pendingDropRef.current = null;
        if (pending && pending.from !== pending.to) {
            TrackPlayerSingleton.reorderMusic(pending.from, pending.to);
        }
    };

    const resetDrag = () => {
        clearAutoScroll();
        flushPendingDrop();
        dragRawRef.current = null;
        setDrag(null);
    };

    const requestClose = () => {
        setOpen(false);
    };

    useBackLayer(open, "play-queue", requestClose);

    // 打开/收起动效与状态复位
    useEffect(() => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        if (open) {
            setClosing(false);
            setVisible(true);
        } else {
            resetDrag();
            search.close();
            if (visibleRef.current) {
                setClosing(true);
                closeTimerRef.current = window.setTimeout(() => {
                    closeTimerRef.current = null;
                    setVisible(false);
                    setClosing(false);
                }, CLOSE_MS);
            }
        }
        return () => {
            if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current);
                closeTimerRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(
        () => () => {
            clearAutoScroll();
            flushPendingDrop();
            if (suppressTimerRef.current !== null) {
                window.clearTimeout(suppressTimerRef.current);
                suppressTimerRef.current = null;
            }
        },
        [],
    );

    // 打开队列时自动定位当前播放歌曲
    useEffect(() => {
        if (!open || !visible || !currentMusic) {
            return;
        }
        const raf = requestAnimationFrame(() => {
            const box = listRef.current;
            const curEl = box?.querySelector<HTMLElement>(".queue-row.current");
            if (box && curEl) {
                curEl.scrollIntoView({ block: "center" });
            }
        });
        return () => cancelAnimationFrame(raf);
        // 仅在刚打开时定位，切歌时不抢用户手动滚动
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, visible]);

    const viewList = search.active ? search.filtered : playList;

    // 稳定 key（允许万一队列中存在重复 platform-id 时也不撞 key，同时不绑定位置 idx）
    const keyedList = useMemo(() => {
        const seen = new Map<string, number>();
        return viewList.map((item) => {
            const base = `${item.platform}-${item.id}`;
            const n = seen.get(base) ?? 0;
            seen.set(base, n + 1);
            return { item, key: n === 0 ? base : `${base}#${n}` };
        });
    }, [viewList]);

    if (!visible) {
        return null;
    }

    const ModeIcon =
        repeatMode === "queue"
            ? IconShuffle
            : repeatMode === "single"
              ? IconRepeatSingle
              : IconRepeatOff;

    const calcTarget = (raw: IDragRaw) => {
        const listEl = listRef.current;
        const len = playList.length;
        if (!listEl || !len || raw.rowH <= 0) {
            return raw.from;
        }
        const rect = listEl.getBoundingClientRect();
        const contentY = raw.lastClientY - rect.top + listEl.scrollTop;
        return Math.min(Math.max(Math.floor(contentY / raw.rowH), 0), len - 1);
    };

    const syncDragVisual = (raw: IDragRaw) => {
        const listEl = listRef.current;
        const scrollDelta = listEl ? listEl.scrollTop - raw.startScrollTop : 0;
        setDrag({
            from: raw.from,
            target: calcTarget(raw),
            dy: raw.lastClientY - raw.startY + scrollDelta,
            rowH: raw.rowH,
        });
    };

    const startEdgeAutoScroll = () => {
        if (autoScrollRafRef.current !== null) {
            return;
        }
        const tick = () => {
            const raw = dragRawRef.current;
            const listEl = listRef.current;
            if (!raw || !listEl) {
                autoScrollRafRef.current = null;
                return;
            }
            const rect = listEl.getBoundingClientRect();
            let delta = 0;
            if (raw.lastClientY < rect.top + 48) {
                delta = -8;
            } else if (raw.lastClientY > rect.bottom - 48) {
                delta = 8;
            }
            if (delta !== 0) {
                const prev = listEl.scrollTop;
                listEl.scrollTop += delta;
                if (listEl.scrollTop !== prev) {
                    syncDragVisual(raw);
                }
                autoScrollRafRef.current = requestAnimationFrame(tick);
            } else {
                autoScrollRafRef.current = null;
            }
        };
        autoScrollRafRef.current = requestAnimationFrame(tick);
    };

    const onDragStart = (e: React.PointerEvent<HTMLButtonElement>, index: number) => {
        if (search.active) {
            return;
        }
        if (pendingDropRef.current) {
            flushPendingDrop();
            setDrag(null);
            return;
        }
        const row = e.currentTarget.closest(".queue-row") as HTMLElement | null;
        if (!row) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        const raw: IDragRaw = {
            from: index,
            startY: e.clientY,
            startScrollTop: listRef.current?.scrollTop ?? 0,
            lastClientY: e.clientY,
            rowH: row.getBoundingClientRect().height,
            pointerId: e.pointerId,
        };
        dragRawRef.current = raw;
        syncDragVisual(raw);
    };

    const onDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
        const raw = dragRawRef.current;
        if (!raw || raw.pointerId !== e.pointerId) {
            return;
        }
        raw.lastClientY = e.clientY;
        const listEl = listRef.current;
        if (listEl) {
            const rect = listEl.getBoundingClientRect();
            if (e.clientY < rect.top + 48 || e.clientY > rect.bottom - 48) {
                startEdgeAutoScroll();
            } else {
                clearAutoScroll();
            }
        }
        syncDragVisual(raw);
    };

    const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, commit: boolean) => {
        const raw = dragRawRef.current;
        if (!raw || raw.pointerId !== e.pointerId) {
            return;
        }
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            // ignore
        }
        clearAutoScroll();
        dragRawRef.current = null;
        raw.lastClientY = e.clientY;
        const target = calcTarget(raw);
        const finalTarget = commit ? target : raw.from;
        suppressRowClickRef.current = true;
        if (suppressTimerRef.current !== null) {
            window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
            suppressRowClickRef.current = false;
            suppressTimerRef.current = null;
        }, DROP_SETTLE_MS + 120);
        // 先平滑滑落至目标槽位，落位后再提交重排，避免松手瞬移
        pendingDropRef.current = { from: raw.from, to: finalTarget };
        setDrag({
            from: raw.from,
            target: finalTarget,
            dy: (finalTarget - raw.from) * raw.rowH,
            rowH: raw.rowH,
            settling: true,
        });
        if (settleTimerRef.current !== null) {
            window.clearTimeout(settleTimerRef.current);
        }
        settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            const pending = pendingDropRef.current;
            pendingDropRef.current = null;
            setDrag(null);
            if (pending && pending.from !== pending.to) {
                TrackPlayerSingleton.reorderMusic(pending.from, pending.to);
            }
        }, DROP_SETTLE_MS);
    };

    const rowShiftStyle = (idx: number): React.CSSProperties | undefined => {
        if (!drag) {
            return undefined;
        }
        if (idx === drag.from) {
            return {
                transform: `translate3d(0, ${drag.dy}px, 0)`,
            };
        }
        if (idx > drag.from && idx <= drag.target) {
            return { transform: `translate3d(0, ${-drag.rowH}px, 0)` };
        }
        if (idx < drag.from && idx >= drag.target) {
            return { transform: `translate3d(0, ${drag.rowH}px, 0)` };
        }
        return undefined;
    };

    const handleClearQueue = () => {
        if (!playList.length) {
            return;
        }
        openConfirm({
            title: "清空播放队列",
            message: `确定清空队列中的 ${playList.length} 首歌曲并停止播放吗？`,
            confirmText: "清空",
            danger: true,
            onConfirm: () => {
                TrackPlayerSingleton.clearPlayListAndStop();
                showToast("已清空播放队列");
            },
        });
    };

    const playing = musicState === "playing";

    return (
        <div
            className={`queue-mask${closing ? " closing" : ""}`}
            onClick={requestClose}
        >
            <div
                className="queue-panel"
                role="dialog"
                aria-modal="true"
                aria-label="播放队列"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <div className="queue-header">
                    <button
                        className="queue-mode"
                        onClick={() => TrackPlayerSingleton.toggleRepeatMode()}
                    >
                        <ModeIcon size={17} />
                        <span>{MODE_LABEL[repeatMode]}</span>
                    </button>
                    <span className="queue-count">({playList.length})</span>
                    <button
                        className={`icon-btn queue-search-toggle${search.open ? " active" : ""}`}
                        aria-label="搜索队列"
                        title="搜索队列"
                        onClick={() => {
                            if (search.open) {
                                search.close();
                            } else {
                                search.setOpen(true);
                            }
                        }}
                    >
                        <IconSearch size={18} />
                    </button>
                    <button
                        className="queue-clear icon-btn"
                        aria-label="清空队列"
                        disabled={!playList.length}
                        onClick={handleClearQueue}
                    >
                        <IconTrash size={18} />
                    </button>
                    <button className="icon-btn" aria-label="关闭队列" onClick={requestClose}>
                        <IconClose size={20} />
                    </button>
                </div>
                {search.open && (
                    <div className="queue-search">
                        <div className="search-input-wrap">
                            <IconSearch size={16} />
                            <input
                                autoFocus
                                value={search.query}
                                placeholder="搜索队列中的歌曲"
                                onChange={(e) => search.setQuery(e.target.value)}
                            />
                            {search.query && (
                                <button
                                    className="ls-clear"
                                    aria-label="清除关键词"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => search.setQuery("")}
                                >
                                    <IconClose size={12} />
                                </button>
                            )}
                        </div>
                    </div>
                )}
                <div className="queue-list" ref={listRef}>
                    {keyedList.map(({ item, key }, idx) => {
                        const isCurrent =
                            currentMusic?.id === item.id &&
                            currentMusic?.platform === item.platform;
                        const shift = rowShiftStyle(idx);
                        const isDragging = drag?.from === idx;
                        const rowCls = [
                            "queue-row",
                            isCurrent ? "current" : "",
                            isDragging
                                ? `dragging${drag?.settling ? " settling" : ""}`
                                : drag
                                  ? "drag-shift"
                                  : "",
                        ]
                            .filter(Boolean)
                            .join(" ");
                        return (
                            <div
                                key={key}
                                className={rowCls}
                                style={shift}
                                onClick={() => {
                                    if (!drag && !suppressRowClickRef.current) {
                                        void TrackPlayerSingleton.play(item);
                                    }
                                }}
                            >
                                <div className="music-row-index">
                                    {isCurrent && musicState === "loading" ? (
                                        <Spinner size={14} strokeWidth={2.2} />
                                    ) : isCurrent ? (
                                        <IconPlaying size={14} paused={!playing} />
                                    ) : (
                                        <span className="row-num">{idx + 1}</span>
                                    )}
                                </div>
                                <div className="queue-row-info">
                                    <div className="queue-row-title">{item.title}</div>
                                    <div className="queue-row-sub">{item.artist}</div>
                                </div>
                                {!search.active && (
                                    <button
                                        className="queue-drag-handle"
                                        aria-label="拖动排序"
                                        title="拖动排序"
                                        onPointerDown={(e) => onDragStart(e, idx)}
                                        onPointerMove={onDragMove}
                                        onPointerUp={(e) => finishDrag(e, true)}
                                        onPointerCancel={(e) => finishDrag(e, false)}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <IconDragHandle size={16} />
                                    </button>
                                )}
                                <button
                                    className="icon-btn"
                                    aria-label={`移除 ${item.title}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        TrackPlayerSingleton.remove(item);
                                    }}
                                >
                                    <IconTrash size={16} />
                                </button>
                            </div>
                        );
                    })}
                    {!playList.length && (
                        <div className="empty-tip">播放队列是空的</div>
                    )}
                    {search.active && !viewList.length && (
                        <div className="empty-tip">没有找到「{search.query.trim()}」相关的歌曲</div>
                    )}
                </div>
            </div>
        </div>
    );
}
