import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import {
    getUserSheets,
    createSheet,
    deleteSheet,
    renameSheet,
    reorderUserSheets,
    sheetsVersionAtom,
    LIKES_SHEET_ID,
} from "@/core/musicSheet";
import { getMusicHistory, musicHistoryVersionAtom } from "@/core/musicHistory";
import { getDownloadedMusicList, downloadsVersionAtom } from "@/core/musicDownload";
import {
    getLocalMusicCount,
    localMusicVersionAtom,
} from "@/core/localMusic";
import { navigate, switchTab } from "@/core/router";
import { useSwipeToDiscover } from "./useSwipeToDiscover";
import {
    openPrompt,
    openConfirm,
    openMusicActions,
    openDrawer,
    showToast,
} from "@/core/uiAtoms";
import Cover from "@/components/base/Cover";
import {
    IconPlus,
    IconMore,
    IconMenu,
    IconHistory,
    IconDownload,
    IconEdit,
    IconFolderMusic,
    IconHeart,
    IconListMusic,
    IconChevronRight,
    IconPlayCircle,
    IconPlay,
    IconSearch,
    IconTrash,
} from "@/components/base/Icons";
import { TrackPlayerSingleton } from "@/core/trackPlayer";

/** 长按触发歌单拖拽的时长（ms）、允许抖动距离（px）与松手落位过渡时长（ms） */
const LONG_PRESS_MS = 320;
const MOVE_CANCEL_PX = 8;
const DROP_SETTLE_MS = 180;

interface ISheetDragState {
    from: number;
    target: number;
    dy: number;
    rowH: number;
    settling?: boolean;
}

interface ISheetDragRaw {
    from: number;
    startY: number;
    lastY: number;
    startScrollTop: number;
    rowH: number;
    touchId: number;
    mouse: boolean;
}

interface IPressPending {
    index: number;
    startX: number;
    startY: number;
    rowH: number;
    touchId: number;
    mouse: boolean;
    timer: number;
}

/** 我的页：我的歌单（含我喜欢的音乐）/ 本地音乐 / 播放历史 / 设置；音源、插件等低频入口收进左上角侧边栏 */
export default function MyMusicPage({ crossSwipe = true }: { crossSwipe?: boolean }) {
    const [drag, setDrag] = useState<ISheetDragState | null>(null);

    // 整页右滑切回「发现」（回到离开时的排行榜子页），与排行榜左滑跨切到本页成对；
    // 手势自带两页跟手滑动，skipSlide 跳过 App 层的 Tab 点击动画。
    // 发现页轨道里还常驻一份本页副本（跨页面板），副本禁用手势避免重复绑事件；
    // 歌单拖拽进行中也暂停跨页横滑，避免手势冲突
    const pageRef = useSwipeToDiscover(
        () => switchTab("discover", { skipSlide: true }),
        crossSwipe && !drag,
    );

    const sheetsVersion = useAtomValue(sheetsVersionAtom);
    const downloadsVersion = useAtomValue(downloadsVersionAtom);
    const localVersion = useAtomValue(localMusicVersionAtom);
    const historyVersion = useAtomValue(musicHistoryVersionAtom);
    void sheetsVersion;
    void downloadsVersion;
    void localVersion;
    void historyVersion;
    const sheets = getUserSheets();
    const likesSheet = sheets.find((it) => it.id === LIKES_SHEET_ID);
    const userSheets = sheets.filter((it) => it.id !== LIKES_SHEET_ID);
    const historyCount = getMusicHistory().length;
    const downloadsCount = getDownloadedMusicList().length;
    const localCount = getLocalMusicCount();

    const userSheetsLenRef = useRef(userSheets.length);
    userSheetsLenRef.current = userSheets.length;
    const pressRef = useRef<IPressPending | null>(null);
    const dragRawRef = useRef<ISheetDragRaw | null>(null);
    const autoScrollRafRef = useRef<number | null>(null);
    const settleTimerRef = useRef<number | null>(null);
    const pendingDropRef = useRef<{ from: number; to: number } | null>(null);
    const suppressClickRef = useRef(false);
    const suppressTimerRef = useRef<number | null>(null);
    const lastTouchAtRef = useRef(0);

    const clearAutoScroll = () => {
        if (autoScrollRafRef.current !== null) {
            cancelAnimationFrame(autoScrollRafRef.current);
            autoScrollRafRef.current = null;
        }
    };

    const clearPendingPress = () => {
        const pending = pressRef.current;
        if (pending) {
            window.clearTimeout(pending.timer);
            pressRef.current = null;
        }
    };

    /** 若上一次拖拽还在落位过渡中，立刻提交落盘避免新操作状态错乱 */
    const flushPendingDrop = () => {
        if (settleTimerRef.current !== null) {
            window.clearTimeout(settleTimerRef.current);
            settleTimerRef.current = null;
        }
        const pending = pendingDropRef.current;
        pendingDropRef.current = null;
        if (pending) {
            setDrag(null);
            if (pending.from !== pending.to) {
                reorderUserSheets(pending.from, pending.to);
            }
        }
    };

    const calcDragMetrics = (raw: ISheetDragRaw) => {
        const len = userSheetsLenRef.current;
        const scrollDelta = (pageRef.current?.scrollTop ?? 0) - raw.startScrollTop;
        const rawDy = raw.lastY - raw.startY + scrollDelta;
        const rowH = raw.rowH || 70;
        const minDy = -raw.from * rowH;
        const maxDy = Math.max(0, len - 1 - raw.from) * rowH;
        const dy = Math.max(minDy - rowH * 0.25, Math.min(maxDy + rowH * 0.25, rawDy));
        const target = Math.max(0, Math.min(len - 1, raw.from + Math.round(rawDy / rowH)));
        return { dy, target, rowH };
    };

    const syncDragVisual = (raw: ISheetDragRaw) => {
        const { dy, target, rowH } = calcDragMetrics(raw);
        setDrag({ from: raw.from, target, dy, rowH });
    };

    const getDragBottomTrigger = (rect: DOMRect) => {
        // 底部菜单与迷你播放条悬浮在滚动页之上，拖拽滚屏的底部触发线需抬高至悬浮区上方
        const chromeH =
            document.querySelector(".bottom-chrome")?.getBoundingClientRect().height ?? 0;
        return rect.bottom - Math.max(68, chromeH + 36);
    };

    const startEdgeAutoScroll = () => {
        if (autoScrollRafRef.current !== null) {
            return;
        }
        const tick = () => {
            const raw = dragRawRef.current;
            const pageEl = pageRef.current;
            if (!raw || !pageEl) {
                autoScrollRafRef.current = null;
                return;
            }
            const rect = pageEl.getBoundingClientRect();
            let delta = 0;
            if (raw.lastY < rect.top + 68) {
                delta = -8;
            } else if (raw.lastY > getDragBottomTrigger(rect)) {
                delta = 8;
            }
            if (delta !== 0) {
                const prev = pageEl.scrollTop;
                pageEl.scrollTop += delta;
                if (pageEl.scrollTop !== prev) {
                    syncDragVisual(raw);
                }
                autoScrollRafRef.current = requestAnimationFrame(tick);
            } else {
                autoScrollRafRef.current = null;
            }
        };
        autoScrollRafRef.current = requestAnimationFrame(tick);
    };

    const finishSheetDrag = (commit: boolean) => {
        clearPendingPress();
        clearAutoScroll();
        const raw = dragRawRef.current;
        if (!raw) {
            return;
        }
        dragRawRef.current = null;
        const { target, rowH } = calcDragMetrics(raw);
        const finalTarget = commit ? target : raw.from;
        suppressClickRef.current = true;
        if (suppressTimerRef.current !== null) {
            window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
            suppressClickRef.current = false;
            suppressTimerRef.current = null;
        }, DROP_SETTLE_MS + 140);
        // 先平滑滑落到目标槽位并还原缩放/阴影，过渡结束再提交重排，避免松手瞬移
        pendingDropRef.current = { from: raw.from, to: finalTarget };
        setDrag({
            from: raw.from,
            target: finalTarget,
            dy: (finalTarget - raw.from) * rowH,
            rowH,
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
                reorderUserSheets(pending.from, pending.to);
            }
        }, DROP_SETTLE_MS);
    };

    const beginLongPress = (
        index: number,
        startX: number,
        startY: number,
        rowEl: HTMLElement,
        touchId: number,
        mouse: boolean,
    ) => {
        if (!crossSwipe || userSheetsLenRef.current < 2 || dragRawRef.current) {
            return;
        }
        if (pendingDropRef.current) {
            flushPendingDrop();
            return;
        }
        clearPendingPress();
        const rowH = rowEl.getBoundingClientRect().height || 70;
        const timer = window.setTimeout(() => {
            const p = pressRef.current;
            if (!p || p.index !== index) {
                return;
            }
            pressRef.current = null;
            const raw: ISheetDragRaw = {
                from: p.index,
                startY: p.startY,
                lastY: p.startY,
                startScrollTop: pageRef.current?.scrollTop ?? 0,
                rowH: p.rowH,
                touchId: p.touchId,
                mouse: p.mouse,
            };
            dragRawRef.current = raw;
            try {
                navigator.vibrate?.(15);
            } catch {
                // ignore
            }
            syncDragVisual(raw);
        }, LONG_PRESS_MS);
        pressRef.current = { index, startX, startY, rowH, touchId, mouse, timer };
    };

    useEffect(() => {
        if (!crossSwipe) {
            return undefined;
        }
        const findTouch = (touches: TouchList, id: number): Touch | null => {
            for (let i = 0; i < touches.length; i += 1) {
                if (touches[i].identifier === id) {
                    return touches[i];
                }
            }
            return null;
        };

        const onTouchMove = (e: TouchEvent) => {
            const pending = pressRef.current;
            if (pending && !pending.mouse) {
                const t = findTouch(e.touches, pending.touchId);
                if (!t || Math.hypot(t.clientX - pending.startX, t.clientY - pending.startY) > MOVE_CANCEL_PX) {
                    clearPendingPress();
                }
                return;
            }
            const raw = dragRawRef.current;
            if (!raw || raw.mouse) {
                return;
            }
            const t = findTouch(e.touches, raw.touchId);
            if (!t) {
                return;
            }
            if (!e.cancelable) {
                finishSheetDrag(false);
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            raw.lastY = t.clientY;
            const pageEl = pageRef.current;
            if (pageEl) {
                const rect = pageEl.getBoundingClientRect();
                if (t.clientY < rect.top + 68 || t.clientY > getDragBottomTrigger(rect)) {
                    startEdgeAutoScroll();
                } else {
                    clearAutoScroll();
                }
            }
            syncDragVisual(raw);
        };

        const onTouchEnd = (e: TouchEvent) => {
            const pending = pressRef.current;
            if (pending && !pending.mouse && !findTouch(e.touches, pending.touchId)) {
                clearPendingPress();
            }
            const raw = dragRawRef.current;
            if (raw && !raw.mouse && !findTouch(e.touches, raw.touchId)) {
                finishSheetDrag(true);
            }
        };

        const onTouchCancel = (e: TouchEvent) => {
            const pending = pressRef.current;
            if (pending && !pending.mouse && !findTouch(e.touches, pending.touchId)) {
                clearPendingPress();
            }
            const raw = dragRawRef.current;
            if (raw && !raw.mouse && !findTouch(e.touches, raw.touchId)) {
                finishSheetDrag(false);
            }
        };

        const onMouseMove = (e: MouseEvent) => {
            const pending = pressRef.current;
            if (pending && pending.mouse) {
                if (Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) > MOVE_CANCEL_PX) {
                    clearPendingPress();
                }
                return;
            }
            const raw = dragRawRef.current;
            if (!raw || !raw.mouse) {
                return;
            }
            e.preventDefault();
            raw.lastY = e.clientY;
            const pageEl = pageRef.current;
            if (pageEl) {
                const rect = pageEl.getBoundingClientRect();
                if (e.clientY < rect.top + 68 || e.clientY > getDragBottomTrigger(rect)) {
                    startEdgeAutoScroll();
                } else {
                    clearAutoScroll();
                }
            }
            syncDragVisual(raw);
        };

        const onMouseUp = () => {
            if (pressRef.current?.mouse) {
                clearPendingPress();
            }
            if (dragRawRef.current?.mouse) {
                finishSheetDrag(true);
            }
        };

        const onPageScroll = () => {
            if (pressRef.current) {
                clearPendingPress();
            }
        };

        const pageEl = pageRef.current;
        window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
        window.addEventListener("touchend", onTouchEnd, true);
        window.addEventListener("touchcancel", onTouchCancel, true);
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
        pageEl?.addEventListener("scroll", onPageScroll, { passive: true });
        return () => {
            window.removeEventListener("touchmove", onTouchMove, true);
            window.removeEventListener("touchend", onTouchEnd, true);
            window.removeEventListener("touchcancel", onTouchCancel, true);
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);
            pageEl?.removeEventListener("scroll", onPageScroll);
            clearPendingPress();
            clearAutoScroll();
            if (settleTimerRef.current !== null) {
                window.clearTimeout(settleTimerRef.current);
                settleTimerRef.current = null;
            }
            if (pendingDropRef.current) {
                const pending = pendingDropRef.current;
                pendingDropRef.current = null;
                if (pending.from !== pending.to) {
                    reorderUserSheets(pending.from, pending.to);
                }
            }
            if (suppressTimerRef.current !== null) {
                window.clearTimeout(suppressTimerRef.current);
                suppressTimerRef.current = null;
            }
        };
    }, [crossSwipe]);

    const sheetRowStyle = (idx: number): React.CSSProperties | undefined => {
        if (!drag) {
            return undefined;
        }
        if (idx === drag.from) {
            return {
                transform: drag.settling
                    ? `translate3d(0, ${drag.dy}px, 0) scale(1)`
                    : `translate3d(0, ${drag.dy}px, 0) scale(1.02)`,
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

    const onCreateSheet = () => {
        openPrompt({
            title: "新建歌单",
            placeholder: "输入歌单名称",
            confirmText: "创建",
            onConfirm: (value) => {
                const title = value.trim();
                if (!title) {
                    showToast("歌单名不能为空");
                    return;
                }
                createSheet(title);
                showToast(`已创建「${title}」`);
            },
        });
    };

    return (
        <div className="page" ref={pageRef}>
            <div className="mine-topbar">
                <button className="icon-btn" aria-label="打开侧边栏" onClick={() => openDrawer()}>
                    <IconMenu size={22} />
                </button>
                <div className="mine-search" onClick={() => navigate("search")}>
                    <IconSearch size={16} />
                    <span>搜索音乐</span>
                </div>
            </div>

            <div className="mine-list">
                <div className="mine-row" onClick={() => navigate("downloads")}>
                    <span className="m-icon">
                        <IconDownload size={21} />
                    </span>
                    <span className="mine-row-label">我的下载</span>
                    <span className="mine-row-extra">{downloadsCount || ""}</span>
                    <span className="chevron">
                        <IconChevronRight size={18} />
                    </span>
                </div>
                <div className="mine-row" onClick={() => navigate("localMusic")}>
                    <span className="m-icon">
                        <IconFolderMusic size={21} />
                    </span>
                    <span className="mine-row-label">本地音乐</span>
                    <span className="mine-row-extra">{localCount || ""}</span>
                    <span className="chevron">
                        <IconChevronRight size={18} />
                    </span>
                </div>
                <div className="mine-row" onClick={() => navigate("history")}>
                    <span className="m-icon">
                        <IconHistory size={21} />
                    </span>
                    <span className="mine-row-label">播放历史</span>
                    <span className="mine-row-extra">{historyCount || ""}</span>
                    <span className="chevron">
                        <IconChevronRight size={18} />
                    </span>
                </div>
            </div>

            <div className="section-title compact">
                我的歌单 ({sheets.length})
                <span className="section-more" onClick={onCreateSheet}>
                    <IconPlus size={12} />
                    新建
                </span>
            </div>

            <div className={`mine-list${drag ? " dragging" : ""}`}>
                <div
                    className="mine-sheet-row"
                    onClick={() => navigate("sheetDetail", { userSheetId: LIKES_SHEET_ID })}
                >
                    {likesSheet?.musicList?.[0]?.artwork ? (
                        <Cover
                            src={likesSheet.musicList[0].artwork}
                            size={50}
                            radius={9}
                        />
                    ) : (
                        <div className="mine-likes-cover">
                            <IconHeart size={22} filled />
                        </div>
                    )}
                    <div className="mine-sheet-info">
                        <div className="mine-sheet-title">我喜欢的音乐</div>
                        <div className="mine-sheet-sub">
                            {likesSheet?.musicList.length ?? 0} 首
                        </div>
                    </div>
                    <button
                        className="icon-btn"
                        aria-label="播放我喜欢的音乐"
                        onClick={(e) => {
                            e.stopPropagation();
                            const list = likesSheet?.musicList ?? [];
                            if (list.length) {
                                TrackPlayerSingleton.playWithReplacePlayList(
                                    list[0],
                                    list,
                                    "my-likes",
                                );
                            } else {
                                showToast("喜欢的音乐还是空的");
                            }
                        }}
                    >
                        <IconPlay size={18} />
                    </button>
                </div>
                {userSheets.map((sheet, idx) => {
                    const isDragging = drag?.from === idx;
                    const rowClass = isDragging
                        ? `mine-sheet-row dragging${drag?.settling ? " settling" : ""}`
                        : `mine-sheet-row${drag ? " drag-shift" : ""}`;
                    return (
                    <div
                        key={sheet.id}
                        className={rowClass}
                        style={sheetRowStyle(idx)}
                        onTouchStart={(e) => {
                            lastTouchAtRef.current = Date.now();
                            if ((e.target as HTMLElement | null)?.closest("button")) {
                                return;
                            }
                            const t = e.touches[0];
                            if (t) {
                                beginLongPress(idx, t.clientX, t.clientY, e.currentTarget, t.identifier, false);
                            }
                        }}
                        onMouseDown={(e) => {
                            if (e.button !== 0 || Date.now() - lastTouchAtRef.current < 700) {
                                return;
                            }
                            if ((e.target as HTMLElement | null)?.closest("button")) {
                                return;
                            }
                            beginLongPress(idx, e.clientX, e.clientY, e.currentTarget, -1, true);
                        }}
                        onContextMenu={(e) => {
                            if (userSheets.length >= 2) {
                                e.preventDefault();
                            }
                        }}
                        onClick={() => {
                            if (suppressClickRef.current || dragRawRef.current) {
                                return;
                            }
                            navigate("sheetDetail", { userSheetId: sheet.id });
                        }}
                    >
                        <Cover
                            src={sheet.musicList?.[0]?.artwork}
                            size={50}
                            radius={9}
                            fallback={<IconListMusic size={20} />}
                        />
                        <div className="mine-sheet-info">
                            <div className="mine-sheet-title">{sheet.title}</div>
                            <div className="mine-sheet-sub">
                                {sheet.musicList?.length ?? 0} 首
                            </div>
                        </div>
                        <button
                            className="icon-btn"
                            aria-label="更多操作"
                            onClick={(e) => {
                                e.stopPropagation();
                                openMusicActions({
                                    musicItem: { id: sheet.id, platform: "__sheet__" } as any,
                                    title: sheet.title,
                                    subtitle: `${sheet.musicList?.length ?? 0} 首歌曲`,
                                    actions: [
                                        {
                                            label: "重命名歌单",
                                            icon: IconEdit,
                                            onClick: () => {
                                                openPrompt({
                                                    title: "重命名歌单",
                                                    defaultValue: sheet.title,
                                                    confirmText: "保存",
                                                    onConfirm: (value) => {
                                                        if (value.trim()) {
                                                            renameSheet(
                                                                sheet.id,
                                                                value.trim(),
                                                            );
                                                        }
                                                    },
                                                });
                                            },
                                        },
                                        {
                                            label: "播放歌单",
                                            icon: IconPlayCircle,
                                            onClick: () => {
                                                if (sheet.musicList?.length) {
                                                    TrackPlayerSingleton.playWithReplacePlayList(
                                                        sheet.musicList[0],
                                                        sheet.musicList,
                                                        sheet.id,
                                                    );
                                                } else {
                                                    showToast("歌单是空的");
                                                }
                                            },
                                        },
                                        {
                                            label: "删除歌单",
                                            icon: IconTrash,
                                            danger: true,
                                            onClick: () => {
                                                openConfirm({
                                                    title: "删除歌单",
                                                    message: `确定删除歌单「${sheet.title}」吗？`,
                                                    confirmText: "删除",
                                                    danger: true,
                                                    onConfirm: () => {
                                                        deleteSheet(sheet.id);
                                                        showToast(`已删除「${sheet.title}」`);
                                                    },
                                                });
                                            },
                                        },
                                    ],
                                });
                            }}
                        >
                            <IconMore size={18} />
                        </button>
                    </div>
                    );
                })}
            </div>
        </div>
    );
}
