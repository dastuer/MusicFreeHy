/**
 * 音乐列表加载骨架屏：占位行与 music-row 同排版（序号列 / 44px 封面 / 两行文字），
 * 加载完成后无缝替换，不会跳动。
 */
export default function MusicListSkeleton({
    rows = 10,
    showIndex = true,
}: {
    rows?: number;
    showIndex?: boolean;
}) {
    return (
        <div className="music-list" aria-hidden>
            {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="music-row skeleton-row">
                    {showIndex ? (
                        <div className="music-row-index">
                            <div className="skeleton-bone sk-index" />
                        </div>
                    ) : null}
                    <div className="skeleton-bone sk-cover" />
                    <div className="skeleton-row-lines">
                        <div className="skeleton-bone sk-title" />
                        <div className="skeleton-bone sk-sub" />
                    </div>
                </div>
            ))}
        </div>
    );
}

/** 3 列歌单/专辑网格骨架屏 */
export function SheetGridSkeleton({ count = 9 }: { count?: number }) {
    return (
        <div className="sheet-grid" aria-hidden>
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="sheet-card-h">
                    <div className="skeleton-bone sk-grid-cover" />
                    <div className="skeleton-bone sk-grid-title" />
                    <div className="skeleton-bone sk-grid-title short" />
                </div>
            ))}
        </div>
    );
}

/** 横滑歌单行骨架屏（用于首页推荐歌单加载态，防止下方内容跳动） */
export function SheetHScrollSkeleton({ count = 4 }: { count?: number }) {
    return (
        <div className="hscroll" aria-hidden>
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="sheet-card-h">
                    <div className="skeleton-bone sk-grid-cover" />
                    <div className="skeleton-bone sk-grid-title" />
                    <div className="skeleton-bone sk-grid-title short" />
                </div>
            ))}
        </div>
    );
}
