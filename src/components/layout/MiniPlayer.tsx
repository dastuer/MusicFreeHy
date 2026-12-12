import { useRef } from "react";
import { useSetAtom } from "jotai";
import Cover from "@/components/base/Cover";
import Spinner from "@/components/base/Spinner";
import { IconPause, IconPlay, IconQueue } from "@/components/base/Icons";
import { useLiquidGlass } from "@/components/base/LiquidGlass";
import {
    TrackPlayerSingleton,
    useCurrentMusic,
    useMusicState,
    useProgress,
} from "@/core/trackPlayer";
import { nowPlayingOpenAtom, queueOpenAtom } from "@/core/uiAtoms";

/** 底部悬浮液态玻璃迷你播放条：支持左右滑切歌、细进度条显示、点击呼出全屏播放页 */
export default function MiniPlayer() {
    const currentMusic = useCurrentMusic();
    const musicState = useMusicState();
    const progress = useProgress();
    const setNowPlayingOpen = useSetAtom(nowPlayingOpenAtom);
    const setQueueOpen = useSetAtom(queueOpenAtom);
    const glass = useLiquidGlass<HTMLDivElement>({
        radius: 28,
        bezel: 17,
        scale: 26,
    });

    const swipeRef = useRef({
        startX: 0,
        startY: 0,
        tracking: false,
        swiped: false,
    });

    if (!currentMusic) {
        return null;
    }

    const playing = musicState === "playing";
    const activeMotion = playing || musicState === "loading";
    const duration = progress.duration || currentMusic.duration || 0;
    const pct = duration > 0 ? Math.min(100, Math.max(0, (progress.position / duration) * 100)) : 0;

    const onTouchStart = (e: React.TouchEvent) => {
        if (e.touches.length !== 1) {
            return;
        }
        swipeRef.current = {
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            tracking: true,
            swiped: false,
        };
    };

    const onTouchEnd = (e: React.TouchEvent) => {
        const s = swipeRef.current;
        if (!s.tracking) {
            return;
        }
        s.tracking = false;
        const t = e.changedTouches[0];
        if (!t) {
            return;
        }
        const dx = t.clientX - s.startX;
        const dy = t.clientY - s.startY;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            s.swiped = true;
            if (dx < 0) {
                void TrackPlayerSingleton.skipToNext();
            } else {
                void TrackPlayerSingleton.skipToPrevious();
            }
            window.setTimeout(() => {
                swipeRef.current.swiped = false;
            }, 260);
        }
    };

    const onTouchCancel = () => {
        swipeRef.current.tracking = false;
    };

    return (
        <div className="mini-player-wrap">
            {glass.filterNode}
            <div
                ref={glass.ref}
                style={glass.style}
                className={`mini-player ${glass.className}${activeMotion ? "" : " paused"}`}
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
                onTouchCancel={onTouchCancel}
            >
                <button
                    className="mini-main"
                    aria-label={`打开正在播放：${currentMusic.title}`}
                    onClick={() => {
                        if (swipeRef.current.swiped) {
                            return;
                        }
                        setNowPlayingOpen(true);
                    }}
                >
                    <Cover
                        src={currentMusic.artwork}
                        size={44}
                        radius={22}
                        eager
                        className={currentMusic.artwork ? "mini-spin" : ""}
                    />
                    <div className="mini-info">
                        <div className="mini-title">{currentMusic.title}</div>
                        <div className="mini-artist">
                            {currentMusic.artist}
                            {musicState === "loading" ? " · 加载中…" : ""}
                        </div>
                    </div>
                </button>
                <button
                    className="mini-btn mini-play-btn"
                    aria-label={playing ? "暂停" : "播放"}
                    onClick={() => TrackPlayerSingleton.togglePlay()}
                >
                    {musicState === "loading" ? (
                        <Spinner size={18} />
                    ) : playing ? (
                        <IconPause size={18} />
                    ) : (
                        <IconPlay size={18} />
                    )}
                </button>
                <button
                    className="mini-btn"
                    aria-label="播放队列"
                    onClick={() => setQueueOpen(true)}
                >
                    <IconQueue size={20} />
                </button>
                <div className="mini-progress" aria-hidden="true">
                    <div className="mini-progress-fill" style={{ width: `${pct}%` }} />
                </div>
            </div>
        </div>
    );
}
