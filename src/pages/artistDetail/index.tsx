import { useEffect, useRef, useState } from "react";
import { useCurrentRoute, goBack, navigate } from "@/core/router";
import { tryPluginMethod } from "@/core/pluginUtils";
import { pickSourcePlugins, useGlobalSource } from "@/core/mediaSource";
import { getPlugins } from "@/core/ipc";
import { TrackPlayerSingleton } from "@/core/trackPlayer";
import MusicList from "@/components/base/MusicList";
import AutoLoadMore from "@/components/base/AutoLoadMore";
import MusicListSkeleton, { SheetGridSkeleton } from "@/components/base/MusicListSkeleton";
import Cover from "@/components/base/Cover";
import { IconBack, IconSearch, IconHeadphone } from "@/components/base/Icons";
import PlayAllBar from "@/components/base/PlayAllBar";
import ListSearchBar, { ListSearchEmpty } from "@/components/base/ListSearchBar";
import { useListSearch } from "@/hooks/useListSearch";
import { showToast } from "@/core/uiAtoms";
import { formatPlayCount, cssUrl } from "@/core/utils";

/** 歌手详情页：getArtistWorks（单曲 / 专辑两个标签） */

export default function ArtistDetailPage() {
    const route = useCurrentRoute();
    const artistItem: IArtist.IArtistItemBase | undefined = route.params.artistItem;
    const [plugins, setPlugins] = useState<any[] | null>(null);
    const sourceHash = useGlobalSource();
    const [worksType, setWorksType] = useState<"music" | "album">("music");
    const [musicList, setMusicList] = useState<IMusic.IMusicItem[]>([]);
    const [albums, setAlbums] = useState<IAlbum.IAlbumItemBase[]>([]);
    const [isEnd, setIsEnd] = useState(false);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    // 吸顶顶栏：滚过 hero 后变实底并显示歌手名
    const topbarRef = useRef<HTMLDivElement | null>(null);
    const heroRef = useRef<HTMLDivElement | null>(null);
    const [topSolid, setTopSolid] = useState(false);

    useEffect(() => {
        getPlugins().then(setPlugins);
    }, []);

    useEffect(() => {
        if (!artistItem) {
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        setMusicList([]);
        setAlbums([]);
        setIsEnd(false);
        setPage(1);
        (async () => {
            const res = await tryPluginMethod<any>(
                pickSourcePlugins(plugins ?? [], "getArtistWorks", sourceHash),
                "getArtistWorks",
                [artistItem, 1, worksType],
            );
            if (cancelled) {
                return;
            }
            if (res?.data) {
                const data = res.data.data ?? [];
                if (worksType === "music") {
                    setMusicList(data);
                } else {
                    setAlbums(data);
                }
                setIsEnd(!!res.data.isEnd || !data.length);
            } else {
                setIsEnd(true);
                setError("加载失败，试试切换音源");
            }
            setLoading(false);
        })();
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artistItem, plugins, sourceHash, worksType, reloadTick]);

    const loadMore = async () => {
        if (!artistItem || loadingMore || isEnd) {
            return;
        }
        setLoadingMore(true);
        const next = page + 1;
        const res = await tryPluginMethod<any>(
            pickSourcePlugins(plugins ?? [], "getArtistWorks", sourceHash),
            "getArtistWorks",
            [artistItem, next, worksType],
        );
        if (res?.data?.data?.length) {
            const data = res.data.data as any[];
            if (worksType === "music") {
                setMusicList((prev) => {
                    const seen = new Set(prev.map((it) => `${it.platform}-${it.id}`));
                    return [...prev, ...data.filter((it) => !seen.has(`${it.platform}-${it.id}`))];
                });
            } else {
                setAlbums((prev) => {
                    const seen = new Set(prev.map((it) => `${it.platform}-${it.id}`));
                    return [...prev, ...data.filter((it) => !seen.has(`${it.platform}-${it.id}`))];
                });
            }
            setIsEnd(!!res.data.isEnd);
            setPage(next);
        } else {
            setIsEnd(true);
        }
        setLoadingMore(false);
    };

    // 局部搜索：仅单曲 tab 提供，搜索已加载部分
    const search = useListSearch(musicList);
    const viewList = search.active ? search.filtered : musicList;
    const switchWorksType = (t: "music" | "album") => {
        setWorksType(t);
        if (t !== "music") {
            search.close();
        }
    };

    if (!artistItem) {
        return (
            <div className="page">
                <div className="sub-header">
                    <button className="icon-btn" aria-label="返回" onClick={() => goBack()}>
                        <IconBack size={22} />
                    </button>
                    <span className="sub-header-title">歌手</span>
                </div>
                <div className="empty-tip">歌手不存在</div>
            </div>
        );
    }

    const avatarUrl = artistItem.avatar ?? artistItem.artwork;

    return (
        <div
            className="page"
            onScroll={(e) => {
                const topbar = topbarRef.current;
                const hero = heroRef.current;
                if (!topbar || !hero) {
                    return;
                }
                setTopSolid(
                    e.currentTarget.scrollTop >= hero.offsetHeight - topbar.offsetHeight,
                );
            }}
        >
            <div
                className={`sub-header detail-topbar${topSolid || search.open ? " solid" : ""}`}
                ref={topbarRef}
            >
                <button className="icon-btn" onClick={() => goBack()}>
                    <IconBack size={22} />
                </button>
                <span className="sub-header-title">
                    {topSolid || search.open ? (artistItem?.name ?? "歌手") : "歌手"}
                </span>
                {worksType === "music" && (
                    <div className="sub-header-actions">
                        <button
                            className="icon-btn"
                            onClick={() => (search.open ? search.close() : search.setOpen(true))}
                            title="搜索本列表"
                        >
                            <IconSearch size={20} />
                        </button>
                    </div>
                )}
            </div>
            {worksType === "music" && search.open && <ListSearchBar search={search} hideEmptyTip />}
            <div className="detail-hero" ref={heroRef}>
                <div
                    className="detail-hero-bg"
                    style={avatarUrl ? { backgroundImage: cssUrl(avatarUrl) } : undefined}
                />
                <div className="detail-hero-content">
                    <Cover src={avatarUrl} size={96} radius={48} fallbackSize={40} />
                    <div className="detail-hero-info">
                        <div className="detail-hero-title">{artistItem.name}</div>
                        {artistItem.worksNum ? (
                            <div className="detail-hero-meta">{artistItem.worksNum} 个作品</div>
                        ) : null}
                    </div>
                </div>
            </div>

            <div className="search-tabs detail-tabs">
                <button
                    className={`search-tab ${worksType === "music" ? "active" : ""}`}
                    onClick={() => switchWorksType("music")}
                >
                    单曲
                </button>
                <button
                    className={`search-tab ${worksType === "album" ? "active" : ""}`}
                    onClick={() => switchWorksType("album")}
                >
                    专辑
                </button>
            </div>

            {worksType === "music" && (
                <PlayAllBar
                    count={viewList.length}
                    onPlayAll={() => {
                        if (viewList.length) {
                            TrackPlayerSingleton.playWithReplacePlayList(
                                viewList[0],
                                viewList,
                                `artist:${artistItem.platform}-${artistItem.id}:music`,
                            );
                        } else {
                            showToast("列表是空的");
                        }
                    }}
                />
            )}

            {loading ? (
                worksType === "album" ? (
                    <SheetGridSkeleton count={6} />
                ) : (
                    <MusicListSkeleton showIndex={false} />
                )
            ) : error && !musicList.length && !albums.length ? (
                <div className="error-tip">
                    <span>{error}</span>
                    <button className="pill" onClick={() => setReloadTick((t) => t + 1)}>
                        重新加载
                    </button>
                </div>
            ) : (
                <>
                    {worksType === "music" && (
                        <>
                            <ListSearchEmpty search={search} />
                            <MusicList
                                musicList={viewList}
                                listId={`artist:${artistItem.platform}-${artistItem.id}:music`}
                                showIndex={false}
                            />
                            {!musicList.length && <div className="empty-tip">没有找到单曲</div>}
                        </>
                    )}
                    {worksType === "album" &&
                        (albums.length ? (
                            <div className="sheet-grid">
                                {albums.map((it) => (
                                    <div
                                        key={`${it.platform}-${it.id}`}
                                        className="sheet-card-h"
                                        onClick={() => navigate("albumDetail", { albumItem: it })}
                                    >
                                        <Cover
                                            src={it.artwork}
                                            radius={12}
                                            className="sheet-grid-cover"
                                        >
                                            {it.worksNum ? (
                                                <span className="card-playcount">
                                                    <IconHeadphone size={11} />
                                                    {formatPlayCount(it.worksNum)}
                                                </span>
                                            ) : null}
                                        </Cover>
                                        <div className="card-title">{it.title}</div>
                                        {it.date && <div className="card-meta-sub">{it.date}</div>}
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="empty-tip">没有找到专辑</div>
                        ))}
                    <AutoLoadMore
                        onLoadMore={loadMore}
                        loadingMore={loadingMore}
                        hasMore={!isEnd && (musicList.length > 0 || albums.length > 0)}
                        itemsLength={worksType === "music" ? musicList.length : albums.length}
                        showEndTip={
                            (worksType === "music" ? musicList.length : albums.length) > 6
                        }
                    />
                </>
            )}
        </div>
    );
}
