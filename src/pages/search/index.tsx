import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCurrentRoute, goBack, navigate, consumePendingPush } from "@/core/router";
import { getPlugins, pluginCall, type SerializedPlugin } from "@/core/ipc";
import {
    pickSourcePlugins,
    useGlobalSource,
    setGlobalSource,
    getDefaultPluginHash,
    AUTO_SOURCE,
} from "@/core/mediaSource";
import {
    addSearchHistory,
    getSearchHistory,
    removeSearchHistory,
    clearSearchHistory,
} from "@/core/searchHistory";
import MusicList from "@/components/base/MusicList";
import AutoLoadMore from "@/components/base/AutoLoadMore";
import MusicListSkeleton from "@/components/base/MusicListSkeleton";
import Cover from "@/components/base/Cover";
import { IconBack, IconClose, IconSearch } from "@/components/base/Icons";
import { formatPlayCount } from "@/core/utils";

/**
 * 搜索页：单曲/歌单/专辑/歌手 四类结果，插件音源切换，搜索历史。
 */

type SearchType = "music" | "sheet" | "album" | "artist";

const TYPE_TABS: { key: SearchType; label: string }[] = [
    { key: "music", label: "单曲" },
    { key: "sheet", label: "歌单" },
    { key: "album", label: "专辑" },
    { key: "artist", label: "歌手" },
];

function dedupe<T extends { id?: string | number; platform?: string }>(prev: T[], data: T[]): T[] {
    const seen = new Set(prev.map((it) => `${it.platform}-${it.id}`));
    return [...prev, ...data.filter((it) => !seen.has(`${it.platform}-${it.id}`))];
}

export default function SearchPage() {
    const route = useCurrentRoute();
    const routeKeyword: string = route.params.keyword ?? "";
    const [input, setInput] = useState(routeKeyword);
    const [keyword, setKeyword] = useState(routeKeyword);
    const [plugins, setPlugins] = useState<SerializedPlugin[] | null>(null);
    const sourceHash = useGlobalSource();
    const [type, setType] = useState<SearchType>("music");
    const [history, setHistory] = useState(getSearchHistory());

    const [musicList, setMusicList] = useState<IMusic.IMusicItem[]>([]);
    const [sheets, setSheets] = useState<IMusic.IMusicSheetItemBase[]>([]);
    const [albums, setAlbums] = useState<IAlbum.IAlbumItemBase[]>([]);
    const [artists, setArtists] = useState<IArtist.IArtistItemBase[]>([]);
    const [isEnd, setIsEnd] = useState(false);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        getPlugins().then(setPlugins);
    }, []);

    // 音源 chips 横向滚动容器：选中项自动滚动到可见区中间
    const chipsRef = useRef<HTMLDivElement | null>(null);
    const chipEls = useRef(new Map<string, HTMLElement>());
    const centerChip = useCallback((hash: string, smooth = true) => {
        const container = chipsRef.current;
        const el = chipEls.current.get(hash);
        if (!container || !el) {
            return;
        }
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const target =
            container.scrollLeft +
            (elRect.left + elRect.width / 2 - (containerRect.left + containerRect.width / 2));
        container.scrollTo({
            left: Math.max(0, Math.min(target, container.scrollWidth - container.clientWidth)),
            behavior: smooth ? "smooth" : "auto",
        });
    }, []);
    // 首次定位（进页 / 插件加载完）不播动画，之后音源变化平滑滚动
    const centeredOnce = useRef(false);
    useEffect(() => {
        if (!chipEls.current.get(sourceHash)) {
            return;
        }
        centerChip(sourceHash, centeredOnce.current);
        centeredOnce.current = true;
    }, [sourceHash, plugins, centerChip]);

    const inputRef = useRef<HTMLInputElement | null>(null);
    // 从导航入口新进本页时自动聚焦抬键盘；返回 / 切 Tab 回来、或带关键词进入时不打扰。
    // 聚焦必须留在点击事件的同步提交阶段（useLayoutEffect，仍是用户手势任务），
    // iOS WKWebView / Android WebView 才会随之弹起软键盘
    useLayoutEffect(() => {
        if (!routeKeyword && consumePendingPush()) {
            inputRef.current?.focus();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const searchGenRef = useRef(0);

    const doSearch = useCallback(
        async (kw: string, searchType: SearchType, pageNum: number, replace: boolean) => {
            if (!kw || !plugins) {
                return;
            }
            const gen = ++searchGenRef.current;
            replace ? setLoading(true) : setLoadingMore(true);
            setError(null);
            const candidates = pickSourcePlugins(plugins, "search", sourceHash);
            let got = false;
            for (const plugin of candidates) {
                try {
                    const res = await pluginCall<any>(plugin.hash, "search", kw, pageNum, searchType);
                    if (gen !== searchGenRef.current) {
                        return;
                    }
                    const data = (res?.data ?? []) as any[];
                    if (searchType === "music") {
                        setMusicList((prev) => (replace ? data : dedupe(prev, data)));
                    } else if (searchType === "sheet") {
                        setSheets((prev) => (replace ? data : dedupe(prev, data)));
                    } else if (searchType === "album") {
                        setAlbums((prev) => (replace ? data : dedupe(prev, data)));
                    } else {
                        setArtists((prev) => (replace ? data : dedupe(prev, data)));
                    }
                    setIsEnd(!!res?.isEnd || !data.length);
                    got = true;
                    break;
                } catch {
                    continue;
                }
            }
            if (gen !== searchGenRef.current) {
                return;
            }
            if (!got && replace) {
                if (searchType === "music") {
                    setMusicList([]);
                } else if (searchType === "sheet") {
                    setSheets([]);
                } else if (searchType === "album") {
                    setAlbums([]);
                } else {
                    setArtists([]);
                }
                setIsEnd(true);
                setError(candidates.length ? "搜索失败，试试切换音源" : "没有可用音源，先安装插件吧");
            } else if (!got) {
                setIsEnd(true);
            }
            setLoading(false);
            setLoadingMore(false);
        },
        [plugins, sourceHash],
    );

    const submit = (kw: string) => {
        const trimmed = kw.trim();
        if (!trimmed) {
            return;
        }
        setInput(trimmed);
        setKeyword(trimmed);
        setHistory(addSearchHistory(trimmed));
    };

    // 关键词 / 类型 / 音源变化：重搜
    useEffect(() => {
        if (!keyword) {
            return;
        }
        setPage(1);
        doSearch(keyword, type, 1, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [keyword, type, sourceHash, plugins]);

    const loadMore = () => {
        if (!keyword || isEnd || loading || loadingMore) {
            return;
        }
        const next = page + 1;
        setPage(next);
        doSearch(keyword, type, next, false);
    };

    const resultCount =
        type === "music" ? musicList.length : type === "sheet" ? sheets.length : type === "album" ? albums.length : artists.length;

    return (
        <div className="page">
            <div className="search-bar">
                <button className="icon-btn" aria-label="返回" onClick={() => goBack()}>
                    <IconBack size={22} />
                </button>
                <div className="search-input-wrap">
                    <IconSearch size={16} />
                    <input
                        ref={inputRef}
                        value={input}
                        placeholder="搜索歌曲、歌单、专辑、歌手"
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                (e.target as HTMLInputElement).blur();
                                submit(input);
                            }
                        }}
                        enterKeyHint="search"
                    />
                    {input && (
                        <button
                            className="ls-clear"
                            aria-label="清空输入"
                            onClick={() => setInput("")}
                        >
                            <IconClose size={12} />
                        </button>
                    )}
                </div>
                <button className="search-submit-btn" onClick={() => submit(input)}>
                    搜索
                </button>
            </div>

            {/* 音源选择 chips：与全局音源联动 */}
            <div className="search-chips" ref={chipsRef}>
                <span
                    ref={(el) => {
                        if (el) chipEls.current.set(AUTO_SOURCE, el);
                        else chipEls.current.delete(AUTO_SOURCE);
                    }}
                    className={`chip ${sourceHash === AUTO_SOURCE ? "active" : ""}`}
                    onClick={() => {
                        setGlobalSource(AUTO_SOURCE);
                        centerChip(AUTO_SOURCE);
                    }}
                >
                    {getDefaultPluginHash() ? "默认音源" : "自动"}
                </span>
                {(plugins ?? [])
                    .filter((p) => p.enabled && p.state === "Mounted" && p.supportedMethods.includes("search"))
                    .map((p) => (
                        <span
                            key={p.hash}
                            ref={(el) => {
                                if (el) chipEls.current.set(p.hash, el);
                                else chipEls.current.delete(p.hash);
                            }}
                            className={`chip ${sourceHash === p.hash ? "active" : ""}`}
                            onClick={() => {
                                setGlobalSource(p.hash);
                                centerChip(p.hash);
                            }}
                        >
                            {p.name}
                        </span>
                    ))}
            </div>

            {!keyword ? (
                <>
                    {history.length > 0 && (
                        <>
                            <div className="section-title compact">
                                搜索历史
                                <span
                                    className="section-more"
                                    onClick={() => setHistory(clearSearchHistory())}
                                >
                                    清空
                                </span>
                            </div>
                            <div className="history-chips">
                                {history.map((kw) => (
                                    <span key={kw} className="chip" onClick={() => submit(kw)}>
                                        {kw}
                                        <button
                                            className="chip-remove"
                                            aria-label={`删除搜索历史 ${kw}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setHistory(removeSearchHistory(kw));
                                            }}
                                        >
                                            <IconClose size={11} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        </>
                    )}
                    <div className="empty-tip">
                        输入关键词开始搜索
                        <br />
                        支持安装的音源插件直接搜歌
                    </div>
                </>
            ) : (
                <>
                    <div className="search-tabs">
                        {TYPE_TABS.map((t) => (
                            <button
                                key={t.key}
                                type="button"
                                className={`search-tab ${type === t.key ? "active" : ""}`}
                                onClick={() => setType(t.key)}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>
                    {error && (
                        <div className="error-tip">
                            <span>{error}</span>
                            <button
                                className="pill"
                                onClick={() => void doSearch(keyword, type, 1, true)}
                            >
                                重试
                            </button>
                        </div>
                    )}
                    {loading ? (
                        <MusicListSkeleton showIndex={type === "music"} />
                    ) : (
                        <>
                            {type === "music" && (
                                <MusicList musicList={musicList} listId={`search:${keyword}`} showIndex />
                            )}
                            {type === "sheet" &&
                                sheets.map((it) => (
                                    <div
                                        key={`${it.platform}-${it.id}`}
                                        className="song-row"
                                        onClick={() => navigate("sheetDetail", { sheetItem: it })}
                                    >
                                        <Cover src={it.artwork} size={50} radius={9} />
                                        <div className="song-row-info">
                                            <div className="song-row-title">{it.title}</div>
                                            <div className="song-row-sub">
                                                {it.creator ?? it.description ?? "歌单"}
                                                {it.playCount ? ` · ${formatPlayCount(it.playCount)}次播放` : ""}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            {type === "album" &&
                                albums.map((it) => (
                                    <div
                                        key={`${it.platform}-${it.id}`}
                                        className="song-row"
                                        onClick={() => navigate("albumDetail", { albumItem: it })}
                                    >
                                        <Cover src={it.artwork} size={50} radius={9} />
                                        <div className="song-row-info">
                                            <div className="song-row-title">{it.title}</div>
                                            <div className="song-row-sub">
                                                专辑{it.artist ? ` · ${it.artist}` : ""}
                                                {it.date ? ` · ${it.date}` : ""}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            {type === "artist" &&
                                artists.map((it) => (
                                    <div
                                        key={`${it.platform}-${it.id}`}
                                        className="song-row"
                                        onClick={() => navigate("artistDetail", { artistItem: it })}
                                    >
                                        <Cover src={it.avatar ?? it.artwork} size={50} radius={25} />
                                        <div className="song-row-info">
                                            <div className="song-row-title">{it.name}</div>
                                            <div className="song-row-sub">
                                                歌手
                                                {it.worksNum ? ` · ${it.worksNum} 个作品` : ""}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            {!resultCount && !error && !loading && (
                                <div className="empty-tip">没有找到相关内容</div>
                            )}
                            <AutoLoadMore
                                onLoadMore={loadMore}
                                loadingMore={loadingMore}
                                hasMore={!isEnd && resultCount > 0}
                                itemsLength={resultCount}
                                showEndTip={resultCount > 6}
                            />
                        </>
                    )}
                </>
            )}
        </div>
    );
}
