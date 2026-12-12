import { useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import {
    TrackPlayerSingleton,
    rateAtom,
    useCurrentMusic,
    useMusicState,
    useProgress,
    useRepeatMode,
    useQuality,
    usePlayingQuality,
    useQualitySwitching,
    useCurrentLyric,
    loadCurrentLyric,
    applyQuality,
    qualityRank,
} from "@/core/trackPlayer";
import type { IQualitySwitchResult, MusicRepeatMode } from "@/core/trackPlayer";
import {
    nowPlayingOpenAtom,
    queueOpenAtom,
    audioEffectOpenAtom,
    openMusicActions,
    openSingleSelect,
    openAddToSheet,
    openSleepTimer,
    openAudioEffectSheet,
    showToast,
    lyricTranslationAtom,
} from "@/core/uiAtoms";
import { setSystemBarDarkOverride } from "@/core/theme";
import { getAudioEffectSettings } from "@/core/audioEffect";
import { formatCountdown, useScheduleCloseCountDown } from "@/core/scheduleClose";
import { isLikedMusic, toggleLike, likesVersionAtom } from "@/core/musicSheet";
import {
    localMusicVersionAtom,
    findLocalRecord,
    matchSingleLocalMusic,
    hasMatchedMeta,
} from "@/core/localMusic";
import { navigate } from "@/core/router";
import { useBackLayer } from "@/core/systemBack";
import { formatSeconds, cssUrl } from "@/core/utils";
import {
    QUALITY_LABEL,
    qualityShortName,
    formatQualitySize,
    downloadMusic,
    downloadingAtom,
    getDownloadRecord,
    downloadsVersionAtom,
} from "@/core/musicDownload";
import Cover from "@/components/base/Cover";
import Slider from "@/components/base/Slider";
import Spinner from "@/components/base/Spinner";
import {
    IconChevronDown,
    IconShuffle,
    IconRepeatOff,
    IconRepeatSingle,
    IconPrev,
    IconNext,
    IconPlay,
    IconPause,
    IconQueue,
    IconHeart,
    IconDownload,
    IconMore,
    IconPlayCircle,
    IconListMusic,
    IconDisc,
    IconMic,
    IconSpeed,
    IconAlarm,
    IconSoundEffect,
} from "@/components/base/Icons";

const QUALITY_ORDER: IMusic.IQualityKey[] = ["low", "standard", "high", "super"];
const RATE_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
const REPEAT_ORDER: MusicRepeatMode[] = ["off", "queue", "single"];
const REPEAT_LABEL: Record<MusicRepeatMode, string> = {
    off: "顺序播放",
    queue: "随机播放",
    single: "单曲循环",
};

/** 歌词滑动激活判定区左右留白：起手落在边缘内不进入激活态，让位给系统侧滑返回 */
const LYRIC_EDGE_MARGIN = 32;

/** 音质切换结果 → 提示语（"cancelled" 时返回空串，不提示） */
function qualitySwitchToast(res: IQualitySwitchResult, requested: IMusic.IQualityKey): string {
    if (res.status === "switched") {
        return `音质已切换为${qualityShortName(res.quality ?? requested)}`;
    }
    if (res.status === "queued") {
        return `音质已设为${qualityShortName(requested)}，下一次播放时生效`;
    }
    if (res.status === "failed") {
        return `切换到${qualityShortName(requested)}失败：${res.reason ?? "未知原因"}，继续用当前音质播放`;
    }
    return "";
}

export default function NowPlaying() {
    const open = useAtomValue(nowPlayingOpenAtom);
    const setNowPlayingOpen = useSetAtom(nowPlayingOpenAtom);
    const currentMusic = useCurrentMusic();
    const [visible, setVisible] = useState(open);
    const [leaving, setLeaving] = useState(false);
    const leaveTimerRef = useRef<number | null>(null);
    const visibleRef = useRef(visible);
    visibleRef.current = visible;

    // 播放队列被清空导致无当前歌曲时自动关闭全屏播放页，避免残留空返回层
    useEffect(() => {
        if (open && !currentMusic) {
            setNowPlayingOpen(false);
        }
    }, [open, currentMusic, setNowPlayingOpen]);

    // 浅色主题进入暗底播放页时，同步原生状态栏为浅色图标
    useEffect(() => {
        if (!open) {
            return;
        }
        setSystemBarDarkOverride(true);
        return () => setSystemBarDarkOverride(false);
    }, [open]);

    useBackLayer(open, "nowplaying", () => setNowPlayingOpen(false));

    const clearLeaveTimer = () => {
        if (leaveTimerRef.current !== null) {
            window.clearTimeout(leaveTimerRef.current);
            leaveTimerRef.current = null;
        }
    };

    useEffect(() => {
        clearLeaveTimer();
        if (open) {
            setLeaving(false);
            setVisible(true);
        } else if (visibleRef.current) {
            setLeaving(true);
            // 兜底：页面不可见等场景下 animationend 可能不派发，超时后强制卸载
            leaveTimerRef.current = window.setTimeout(() => {
                leaveTimerRef.current = null;
                setVisible(false);
                setLeaving(false);
            }, 380);
        }
        return clearLeaveTimer;
    }, [open]);

    if (!visible) {
        return null;
    }
    return (
        <NowPlayingInner
            leaving={leaving}
            onLeaveEnd={() => {
                clearLeaveTimer();
                setVisible(false);
                setLeaving(false);
            }}
        />
    );
}

function NowPlayingInner({
    leaving,
    onLeaveEnd,
}: {
    leaving: boolean;
    onLeaveEnd: () => void;
}) {
    const setNowPlayingOpen = useSetAtom(nowPlayingOpenAtom);
    const setQueueOpen = useSetAtom(queueOpenAtom);
    const currentMusic = useCurrentMusic();
    const musicState = useMusicState();
    const progress = useProgress();
    const repeatMode = useRepeatMode();
    const quality = useQuality();
    const playingQuality = usePlayingQuality();
    const switchingQuality = useQualitySwitching();
    const lyric = useCurrentLyric();
    const rate = useAtomValue(rateAtom);
    const showTranslation = useAtomValue(lyricTranslationAtom);
    const likesVersion = useAtomValue(likesVersionAtom);
    const isDownloading = useAtomValue(downloadingAtom);
    const downloadsVersion = useAtomValue(downloadsVersionAtom);
    const lmVersion = useAtomValue(localMusicVersionAtom);
    const fxSheetOpen = useAtomValue(audioEffectOpenAtom);
    const sleepCountDown = useScheduleCloseCountDown();

    void likesVersion;
    void lmVersion;
    void fxSheetOpen;

    const [matchingMeta, setMatchingMeta] = useState(false);
    const [showLyrics, setShowLyrics] = useState(false);
    const [dragPos, setDragPos] = useState<number | null>(null);

    const rootRef = useRef<HTMLDivElement | null>(null);
    const headerRef = useRef<HTMLDivElement | null>(null);
    const lyricBoxRef = useRef<HTMLDivElement | null>(null);
    const pullDismissedRef = useRef(false);
    const suppressTapRef = useRef(false);

    const liked = currentMusic ? isLikedMusic(currentMusic) : false;
    const playing = musicState === "playing";
    const duration = progress.duration || currentMusic?.duration || 0;
    const position = progress.position || 0;
    const musicKey = currentMusic ? `${currentMusic.platform}-${currentMusic.id}` : "";

    const downloadedRecord = useMemo(() => {
        void downloadsVersion;
        return currentMusic ? getDownloadRecord(currentMusic) : undefined;
    }, [currentMusic, downloadsVersion]);

    // 加载当前曲目歌词
    useEffect(() => {
        if (currentMusic) {
            void loadCurrentLyric(currentMusic);
        }
    }, [currentMusic]);

    // 切歌时清空拖动预览
    useEffect(() => {
        setDragPos(null);
    }, [musicKey]);

    // 当前歌词行（封面模式下也算出单句预览，提示用户可点开歌词）
    const activeLyricIndex = useMemo(() => {
        if (!lyric.length) {
            return -1;
        }
        const t = dragPos ?? position;
        let idx = -1;
        for (let i = 0; i < lyric.length; i += 1) {
            if (lyric[i].time <= t) {
                idx = i;
            } else {
                break;
            }
        }
        return idx;
    }, [lyric, position, dragPos]);

    // 歌词手势寻行状态
    const [isSeekingLyric, setIsSeekingLyric] = useState(false);
    const [seekTargetIndex, setSeekTargetIndex] = useState(-1);
    const [seekScrollTick, setSeekScrollTick] = useState(0);
    const isSeekingRef = useRef(false);
    const touchActiveRef = useRef(false);
    const settleTimerRef = useRef<number | null>(null);
    const resumeTimerRef = useRef<number | null>(null);
    const programmaticScrollUntilRef = useRef(0);
    const didInitialLyricScrollRef = useRef(false);

    const clearSeekTimers = () => {
        if (resumeTimerRef.current !== null) {
            window.clearTimeout(resumeTimerRef.current);
            resumeTimerRef.current = null;
        }
        if (settleTimerRef.current !== null) {
            window.clearTimeout(settleTimerRef.current);
            settleTimerRef.current = null;
        }
    };

    const endSeek = () => {
        clearSeekTimers();
        isSeekingRef.current = false;
        setIsSeekingLyric(false);
        setSeekTargetIndex(-1);
    };

    useEffect(() => () => clearSeekTimers(), []);

    // 切歌或切离歌词时复位寻行态和首次定位标记
    useEffect(() => {
        endSeek();
        didInitialLyricScrollRef.current = false;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [musicKey, showLyrics]);

    /** 计算当前停在视口中线处的歌词行索引 */
    const calcFocusLineIndex = () => {
        const box = lyricBoxRef.current;
        if (!box || !lyric.length) {
            return -1;
        }
        const centerY = box.scrollTop + box.clientHeight / 2;
        let bestIdx = 0;
        let bestDist = Infinity;
        box.querySelectorAll<HTMLElement>("[data-lrc-idx]").forEach((el) => {
            const mid = el.offsetTop + el.offsetHeight / 2;
            const dist = Math.abs(mid - centerY);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = Number(el.dataset.lrcIdx);
            }
        });
        return bestIdx;
    };

    const scrollLyricTo = (index: number, behavior: ScrollBehavior) => {
        const box = lyricBoxRef.current;
        if (!box || index < 0) {
            return;
        }
        const el = box.querySelector<HTMLElement>(`[data-lrc-idx="${index}"]`);
        if (!el) {
            return;
        }
        const top = Math.max(0, el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2);
        programmaticScrollUntilRef.current =
            performance.now() + (behavior === "smooth" ? 480 : 120);
        box.scrollTo({ top, behavior });
    };

    const beginSeek = () => {
        clearSeekTimers();
        isSeekingRef.current = true;
        setIsSeekingLyric(true);
        setSeekTargetIndex(calcFocusLineIndex());
    };

    const scheduleResume = () => {
        if (resumeTimerRef.current !== null) {
            window.clearTimeout(resumeTimerRef.current);
        }
        resumeTimerRef.current = window.setTimeout(() => {
            resumeTimerRef.current = null;
            endSeek();
        }, 3000);
    };

    const startSettleCountdown = () => {
        if (settleTimerRef.current !== null) {
            window.clearTimeout(settleTimerRef.current);
        }
        settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            if (!isSeekingRef.current || !lyricBoxRef.current) {
                return;
            }
            const idx = calcFocusLineIndex();
            if (idx >= 0) {
                setSeekTargetIndex(idx);
                setSeekScrollTick((t) => t + 1);
            }
            scheduleResume();
        }, 180);
    };

    const onLyricTouchStart = (e: React.TouchEvent) => {
        touchActiveRef.current = true;
        const x = e.touches[0]?.clientX ?? 0;
        if (x < LYRIC_EDGE_MARGIN || x > window.innerWidth - LYRIC_EDGE_MARGIN) {
            return;
        }
        beginSeek();
    };

    const onLyricTouchEnd = () => {
        touchActiveRef.current = false;
        if (isSeekingRef.current) {
            startSettleCountdown();
        }
    };

    const onLyricTouchCancel = () => {
        touchActiveRef.current = false;
        if (isSeekingRef.current) {
            endSeek();
        }
    };

    const onLyricWheel = () => {
        beginSeek();
        touchActiveRef.current = false;
        startSettleCountdown();
    };

    const onLyricScroll = () => {
        // 忽略程序发起的 scrollTo，避免平滑滚动回调重新触发倒计时循环
        if (!isSeekingRef.current || performance.now() < programmaticScrollUntilRef.current) {
            return;
        }
        setSeekTargetIndex(calcFocusLineIndex());
        if (touchActiveRef.current) {
            if (settleTimerRef.current !== null) {
                window.clearTimeout(settleTimerRef.current);
                settleTimerRef.current = null;
            }
        } else {
            startSettleCountdown();
        }
    };

    const playSeekTarget = () => {
        const target = lyric[seekTargetIndex];
        if (target) {
            TrackPlayerSingleton.seekTo(target.time);
        }
        endSeek();
    };

    // 滑动停止后将目标行对齐视口中心
    useEffect(() => {
        if (!seekScrollTick || !isSeekingLyric || seekTargetIndex < 0) {
            return;
        }
        scrollLyricTo(seekTargetIndex, "smooth");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [seekScrollTick]);

    // 自动跟随歌词：首次打开瞬间定位，后续逐行平滑跟随
    useEffect(() => {
        if (!showLyrics || isSeekingLyric || activeLyricIndex < 0 || touchActiveRef.current) {
            return;
        }
        const behavior: ScrollBehavior = didInitialLyricScrollRef.current ? "smooth" : "auto";
        didInitialLyricScrollRef.current = true;
        scrollLyricTo(activeLyricIndex, behavior);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeLyricIndex, isSeekingLyric, showLyrics, lyric.length]);

    // 本地音乐词图就绪检测
    const localRecord =
        currentMusic?.platform === "local" ? findLocalRecord(currentMusic) : undefined;
    const [metaReady, setMetaReady] = useState<{ lyric: boolean; cover: boolean } | null>(null);
    useEffect(() => {
        let alive = true;
        if (!localRecord) {
            setMetaReady(null);
            return;
        }
        void Promise.all([
            hasMatchedMeta(localRecord, "lyric"),
            hasMatchedMeta(localRecord, "cover"),
        ]).then(([lyricReady, coverReady]) => {
            if (alive) {
                setMetaReady({ lyric: lyricReady, cover: coverReady });
            }
        });
        return () => {
            alive = false;
        };
    }, [localRecord, lmVersion]);

    // 全屏跟手下拉收起手势（顶栏、封面区以及歌词顶部均可下拉）
    useEffect(() => {
        const root = rootRef.current;
        if (!root) {
            return;
        }
        let active = false;
        let settled = true;
        let startX = 0;
        let startY = 0;
        let dy = 0;
        let lastY = 0;
        let lastT = 0;
        let velocity = 0;
        let bounceTimer: number | null = null;
        let closeTimer: number | null = null;
        let tapTimer: number | null = null;

        const clearPullTimers = () => {
            if (bounceTimer !== null) {
                window.clearTimeout(bounceTimer);
                bounceTimer = null;
            }
            if (closeTimer !== null) {
                window.clearTimeout(closeTimer);
                closeTimer = null;
            }
            if (tapTimer !== null) {
                window.clearTimeout(tapTimer);
                tapTimer = null;
            }
        };

        const canStartPull = (target: EventTarget | null) => {
            const el = target as HTMLElement | null;
            if (!el) {
                return false;
            }
            if (el.closest(".slider") || el.closest(".np-controls") || el.closest(".np-func-row")) {
                return false;
            }
            if (headerRef.current?.contains(el)) {
                return true;
            }
            if (showLyrics && lyricBoxRef.current?.contains(el)) {
                return lyricBoxRef.current.scrollTop <= 1;
            }
            return true;
        };

        const onTouchStart = (e: TouchEvent) => {
            if (leaving || pullDismissedRef.current || e.touches.length !== 1) {
                return;
            }
            if (!canStartPull(e.target)) {
                settled = true;
                return;
            }
            if (bounceTimer !== null) {
                window.clearTimeout(bounceTimer);
                bounceTimer = null;
            }
            const t = e.touches[0];
            active = false;
            settled = false;
            startX = t.clientX;
            startY = t.clientY;
            dy = 0;
            lastY = t.clientY;
            lastT = performance.now();
            velocity = 0;
        };

        const onTouchMove = (e: TouchEvent) => {
            if (settled || e.touches.length !== 1) {
                return;
            }
            const t = e.touches[0];
            const dx = t.clientX - startX;
            const curDy = t.clientY - startY;
            if (!active) {
                if (Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(curDy)) {
                    settled = true;
                    return;
                }
                if (curDy < -8) {
                    settled = true;
                    return;
                }
                if (curDy > 10 && curDy > Math.abs(dx) * 1.15) {
                    active = true;
                    root.style.animation = "none";
                    root.style.transition = "none";
                } else {
                    return;
                }
            }
            e.preventDefault();
            dy = Math.max(0, curDy);
            const now = performance.now();
            const dt = now - lastT;
            if (dt > 0) {
                velocity = (t.clientY - lastY) / dt;
            }
            lastY = t.clientY;
            lastT = now;
            const h = root.clientHeight || window.innerHeight || 1;
            root.style.transform = `translateY(${dy}px)`;
            root.style.opacity = String(Math.max(0.35, 1 - dy / (h * 1.15)));
        };

        const finishPull = (cancelled: boolean) => {
            settled = true;
            if (!active) {
                return;
            }
            active = false;
            suppressTapRef.current = true;
            if (tapTimer !== null) {
                window.clearTimeout(tapTimer);
            }
            tapTimer = window.setTimeout(() => {
                suppressTapRef.current = false;
                tapTimer = null;
            }, 320);

            const h = root.clientHeight || window.innerHeight || 1;
            if (!cancelled && (dy > Math.min(130, h * 0.2) || velocity > 0.48)) {
                pullDismissedRef.current = true;
                root.style.transition = "transform 0.22s ease-in, opacity 0.22s ease-in";
                root.style.transform = "translateY(100%)";
                root.style.opacity = "0";
                closeTimer = window.setTimeout(() => {
                    closeTimer = null;
                    setNowPlayingOpen(false);
                    onLeaveEnd();
                }, 220);
            } else {
                root.style.transition =
                    "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease-out";
                root.style.transform = "translateY(0)";
                root.style.opacity = "1";
                bounceTimer = window.setTimeout(() => {
                    bounceTimer = null;
                    root.style.transition = "";
                    root.style.transform = "";
                    root.style.opacity = "";
                }, 250);
            }
        };

        const onTouchEnd = () => finishPull(false);
        const onTouchCancel = () => finishPull(true);

        root.addEventListener("touchstart", onTouchStart, { passive: true });
        root.addEventListener("touchmove", onTouchMove, { passive: false });
        root.addEventListener("touchend", onTouchEnd);
        root.addEventListener("touchcancel", onTouchCancel);
        return () => {
            clearPullTimers();
            root.removeEventListener("touchstart", onTouchStart);
            root.removeEventListener("touchmove", onTouchMove);
            root.removeEventListener("touchend", onTouchEnd);
            root.removeEventListener("touchcancel", onTouchCancel);
        };
    }, [showLyrics, leaving, setNowPlayingOpen, onLeaveEnd]);

    if (!currentMusic) {
        return null;
    }

    const canFetchMeta = !!localRecord && !!metaReady && (!metaReady.lyric || !metaReady.cover);

    const fetchMetaForCurrent = async () => {
        if (matchingMeta) {
            return;
        }
        setMatchingMeta(true);
        try {
            const r = await matchSingleLocalMusic(currentMusic);
            if (!r.matched) {
                showToast(
                    "这首没搜到合适的歌词或封面，可到「本地音乐 → 匹配歌词与封面」换个音源再试",
                    4200,
                );
            } else {
                const got = [r.gotLyric ? "歌词" : "", r.gotCover ? "封面" : ""]
                    .filter(Boolean)
                    .join("与");
                showToast(`已获取${got}${r.source ? `（${r.source}）` : ""}`);
            }
        } catch (e: any) {
            showToast(e?.message ?? String(e), 3600);
        } finally {
            setMatchingMeta(false);
        }
    };

    const close = () => {
        endSeek();
        setNowPlayingOpen(false);
    };

    const qualityOptions = () => {
        const supported = QUALITY_ORDER.filter((q) => currentMusic.qualities?.[q]);
        return (supported.length ? supported : QUALITY_ORDER).map((q) => ({
            value: q,
            label: QUALITY_LABEL[q],
            desc: formatQualitySize(currentMusic.qualities?.[q]?.size),
        }));
    };

    const openQualitySheet = () => {
        const effectiveQuality = playingQuality ?? quality;
        openSingleSelect({
            title: "播放音质",
            subtitle: switchingQuality
                ? "正在缓冲新音质，当前播放不中断"
                : playingQuality && playingQuality !== quality
                  ? `当前音源按${qualityShortName(playingQuality)}播放，选择其他音质可重新尝试`
                  : undefined,
            options: qualityOptions(),
            value: effectiveQuality,
            onSelect: async (v) => {
                const next = v as IMusic.IQualityKey;
                const msg = qualitySwitchToast(await applyQuality(next), next);
                if (msg) {
                    showToast(msg);
                }
            },
        });
    };

    const openDownloadSheet = () => {
        openSingleSelect({
            title: "下载音质",
            options: qualityOptions().map((opt) => {
                const q = opt.value as IMusic.IQualityKey;
                const existing = downloadedRecord?.quality;
                if (existing) {
                    const rank = qualityRank(q) - qualityRank(existing);
                    if (rank < 0) {
                        return { ...opt, desc: "已有更高音质，下载会跳过" };
                    }
                    if (rank === 0) {
                        return { ...opt, desc: "已下载，重复下载会跳过" };
                    }
                    return { ...opt, desc: "覆盖升级现有文件" };
                }
                return opt;
            }),
            onSelect: (v) => {
                downloadMusic(currentMusic, v as IMusic.IQualityKey);
            },
        });
    };

    const openRateSheet = () => {
        openSingleSelect({
            title: "倍速播放",
            options: RATE_OPTIONS.map((r) => ({ value: String(r), label: `${r}x` })),
            value: String(rate),
            onSelect: (v) => {
                const next = Number(v);
                void TrackPlayerSingleton.setRate(next);
                showToast(`已切换为 ${next}x 倍速`);
            },
        });
    };

    const fxSettings = getAudioEffectSettings();
    const hasActiveMoreBadge = fxSettings.enabled || sleepCountDown !== null || rate !== 1;

    const openMoreSheet = () => {
        openMusicActions({
            musicItem: currentMusic,
            actions: [
                {
                    label: "下一首播放",
                    icon: IconPlayCircle,
                    onClick: () => {
                        TrackPlayerSingleton.addNext(currentMusic);
                        showToast("已添加到下一首播放");
                    },
                },
                {
                    label: "收藏到歌单",
                    icon: IconListMusic,
                    onClick: () => openAddToSheet([currentMusic]),
                },
                ...(currentMusic.albumId !== undefined
                    ? [
                          {
                              label: "查看专辑",
                              icon: IconDisc,
                              onClick: () => {
                                  close();
                                  navigate("albumDetail", {
                                      albumItem: {
                                          id: currentMusic.albumId,
                                          platform: currentMusic.platform,
                                          title: currentMusic.album,
                                          artwork: currentMusic.artwork,
                                          artist: currentMusic.artist,
                                      },
                                  });
                              },
                          },
                      ]
                    : []),
                ...(currentMusic.artistId !== undefined
                    ? [
                          {
                              label: "查看歌手",
                              icon: IconMic,
                              onClick: () => {
                                  close();
                                  navigate("artistDetail", {
                                      artistItem: {
                                          id: currentMusic.artistId,
                                          platform: currentMusic.platform,
                                          name: currentMusic.artist,
                                          avatar: currentMusic.artwork,
                                      },
                                  });
                              },
                          },
                      ]
                    : []),
                {
                    label: rate !== 1 ? `倍速播放 · ${rate}x` : "倍速播放",
                    icon: IconSpeed,
                    onClick: openRateSheet,
                },
                {
                    label:
                        sleepCountDown !== null
                            ? `定时关闭 · ${formatCountdown(sleepCountDown)}`
                            : "定时关闭",
                    icon: IconAlarm,
                    onClick: openSleepTimer,
                },
                {
                    label: `音效 · ${fxSettings.enabled ? fxSettings.preset : "关"}`,
                    icon: IconSoundEffect,
                    onClick: openAudioEffectSheet,
                },
            ],
        });
    };

    const handleToggleRepeat = () => {
        const nextMode = REPEAT_ORDER[(REPEAT_ORDER.indexOf(repeatMode) + 1) % REPEAT_ORDER.length];
        TrackPlayerSingleton.toggleRepeatMode();
        showToast(REPEAT_LABEL[nextMode], 1400);
    };

    const RepeatIcon =
        repeatMode === "queue"
            ? IconShuffle
            : repeatMode === "single"
              ? IconRepeatSingle
              : IconRepeatOff;

    const coverLyricHint =
        activeLyricIndex >= 0
            ? lyric[activeLyricIndex]?.lrc
            : lyric.length > 0
              ? lyric[0]?.lrc
              : "";

    const shownPosition = dragPos ?? position;

    return (
        <div
            ref={rootRef}
            className={`np-root${leaving ? " np-out" : ""}`}
            onAnimationEnd={(e) => {
                if (leaving && e.target === e.currentTarget && e.animationName === "np-out") {
                    onLeaveEnd();
                }
            }}
        >
            <div className="np-bg-wrap">
                <div
                    className="np-bg"
                    style={
                        currentMusic.artwork
                            ? { backgroundImage: cssUrl(currentMusic.artwork) }
                            : undefined
                    }
                />
            </div>
            <div className="np-content">
                <div className="np-pull-bar" />
                <div className="np-header" ref={headerRef}>
                    <button className="icon-btn" aria-label="收起播放页" onClick={close}>
                        <IconChevronDown size={24} />
                    </button>
                    <div className="np-header-center">
                        <div className="np-header-title">{currentMusic.title}</div>
                        <div className="np-header-artist">{currentMusic.artist}</div>
                    </div>
                    <button
                        className="np-mode-pill"
                        aria-label={showLyrics ? "切换封面视图" : "切换歌词视图"}
                        onClick={() => {
                            endSeek();
                            setShowLyrics((v) => !v);
                        }}
                    >
                        {showLyrics ? "封面" : "歌词"}
                    </button>
                </div>

                <div className="np-stage-container">
                    {showLyrics ? (
                        lyric.length ? (
                            <div
                                className="np-lyrics"
                                ref={lyricBoxRef}
                                onTouchStart={onLyricTouchStart}
                                onTouchEnd={onLyricTouchEnd}
                                onTouchCancel={onLyricTouchCancel}
                                onWheel={onLyricWheel}
                                onScroll={onLyricScroll}
                                onClick={() => {
                                    if (suppressTapRef.current) {
                                        return;
                                    }
                                    endSeek();
                                    setShowLyrics(false);
                                }}
                            >
                                {lyric.map((line, idx) => {
                                    if (isSeekingLyric && idx === seekTargetIndex) {
                                        return (
                                            <div
                                                key={`${line.time}-${idx}`}
                                                data-lrc-idx={idx}
                                                className="np-lyric-line np-lyric-seekline"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <span className="np-lyric-seek-time">
                                                    {formatSeconds(line.time)}
                                                </span>
                                                <div className="np-lyric-seek-text">
                                                    {line.lrc}
                                                    {showTranslation && line.translation && (
                                                        <div className="np-lyric-trans">
                                                            {line.translation}
                                                        </div>
                                                    )}
                                                </div>
                                                <button
                                                    className="np-lyric-seek-play"
                                                    aria-label="跳转到此句歌词"
                                                    onClick={playSeekTarget}
                                                >
                                                    <IconPlay size={18} />
                                                </button>
                                            </div>
                                        );
                                    }
                                    const isActive =
                                        idx ===
                                        (isSeekingLyric ? seekTargetIndex : activeLyricIndex);
                                    return (
                                        <div
                                            key={`${line.time}-${idx}`}
                                            data-lrc-idx={idx}
                                            className={`np-lyric-line${isActive ? " active" : ""}`}
                                            onClick={(e) => {
                                                if (suppressTapRef.current) {
                                                    return;
                                                }
                                                if (!isActive) {
                                                    e.stopPropagation();
                                                    TrackPlayerSingleton.seekTo(line.time);
                                                    endSeek();
                                                }
                                            }}
                                        >
                                            {line.lrc}
                                            {showTranslation && line.translation && (
                                                <div className="np-lyric-trans">
                                                    {line.translation}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div
                                className="np-lyric-empty-wrap"
                                onClick={() => {
                                    if (!suppressTapRef.current) {
                                        setShowLyrics(false);
                                    }
                                }}
                            >
                                <span>暂无歌词</span>
                                <span className="np-lyric-empty-sub">轻点任意处返回封面</span>
                            </div>
                        )
                    ) : (
                        <div
                            className="np-stage"
                            onClick={() => {
                                if (!suppressTapRef.current) {
                                    setShowLyrics(true);
                                }
                            }}
                        >
                            <div className={`np-cover${playing ? "" : " paused"}`}>
                                <Cover
                                    src={currentMusic.artwork}
                                    size="100%"
                                    radius={20}
                                    fallbackSize={68}
                                    eager
                                />
                            </div>
                            <div className="np-cover-lyric-hint">
                                {coverLyricHint || "轻点封面查看歌词"}
                            </div>
                        </div>
                    )}
                </div>

                {canFetchMeta && (
                    <div className="np-fetch-row">
                        <button
                            className="np-fetch-btn"
                            disabled={matchingMeta}
                            onClick={fetchMetaForCurrent}
                        >
                            {matchingMeta ? (
                                <>
                                    <Spinner size={12} strokeWidth={2.2} />
                                    正在获取…
                                </>
                            ) : !metaReady || (metaReady.lyric && metaReady.cover) ? (
                                "获取封面歌词"
                            ) : metaReady.lyric ? (
                                "获取封面"
                            ) : metaReady.cover ? (
                                "获取歌词"
                            ) : (
                                "获取封面歌词"
                            )}
                        </button>
                    </div>
                )}

                <div className="np-func-row">
                    <button
                        className={`np-func${switchingQuality ? " switching" : ""}`}
                        aria-label="切换音质"
                        onClick={openQualitySheet}
                    >
                        <span className="np-func-quality">
                            {qualityShortName(playingQuality ?? quality)}
                        </span>
                    </button>
                    <button
                        className={`np-func${liked ? " active" : ""}`}
                        style={liked ? { color: "var(--primary-color)" } : undefined}
                        aria-label={liked ? "取消喜欢" : "喜欢"}
                        onClick={() => toggleLike(currentMusic)}
                    >
                        <IconHeart size={23} filled={liked} />
                    </button>
                    <button
                        className="np-func"
                        aria-label="下载歌曲"
                        onClick={openDownloadSheet}
                    >
                        {isDownloading ? <Spinner size={22} /> : <IconDownload size={23} />}
                    </button>
                    <button
                        className="np-func"
                        aria-label="更多操作"
                        onClick={openMoreSheet}
                    >
                        <IconMore size={23} />
                        {hasActiveMoreBadge && <span className="np-func-dot" />}
                    </button>
                </div>

                <div className="np-progress">
                    <span className="np-progress-time">{formatSeconds(shownPosition)}</span>
                    <Slider
                        value={position}
                        max={duration}
                        disabled={duration <= 0}
                        onChange={setDragPos}
                        onCommit={(v) => TrackPlayerSingleton.seekTo(v)}
                    />
                    <span className="np-progress-time">{formatSeconds(duration)}</span>
                </div>

                <div className="np-controls">
                    <button
                        className="np-ctrl"
                        aria-label={`播放模式：${REPEAT_LABEL[repeatMode]}`}
                        onClick={handleToggleRepeat}
                    >
                        <RepeatIcon size={22} />
                    </button>
                    <button
                        className="np-ctrl"
                        aria-label="上一首"
                        onClick={() => TrackPlayerSingleton.skipToPrevious()}
                    >
                        <IconPrev size={28} />
                    </button>
                    <button
                        className="np-ctrl np-play"
                        aria-label={playing ? "暂停" : "播放"}
                        onClick={() => TrackPlayerSingleton.togglePlay()}
                    >
                        {musicState === "loading" ? (
                            <Spinner size={28} strokeWidth={2.6} />
                        ) : playing ? (
                            <IconPause size={28} />
                        ) : (
                            <IconPlay size={28} />
                        )}
                    </button>
                    <button
                        className="np-ctrl"
                        aria-label="下一首"
                        onClick={() => TrackPlayerSingleton.skipToNext()}
                    >
                        <IconNext size={28} />
                    </button>
                    <button
                        className="np-ctrl"
                        aria-label="播放队列"
                        onClick={() => setQueueOpen(true)}
                    >
                        <IconQueue size={22} />
                    </button>
                </div>
            </div>
        </div>
    );
}
