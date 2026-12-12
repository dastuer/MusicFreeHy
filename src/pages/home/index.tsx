import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { homeTabAtom, openDrawer, showToast } from "@/core/uiAtoms";
import { getPlugins, type SerializedPlugin } from "@/core/ipc";
import { pickSourcePlugins, useGlobalSource, usePluginsVersion } from "@/core/mediaSource";
import { tryPluginMethod } from "@/core/pluginUtils";
import Cover from "@/components/base/Cover";
import AutoLoadMore from "@/components/base/AutoLoadMore";
import { SheetGridSkeleton, SheetHScrollSkeleton } from "@/components/base/MusicListSkeleton";
import PullToRefresh from "@/components/base/PullToRefresh";
import { navigate, switchTab, useCurrentRoute } from "@/core/router";
import {
    IconMenu,
    IconSearch,
    IconToplist,
    IconListMusic,
    IconHistory,
    IconPlay,
    IconHeadphone,
    IconChevronDown,
} from "@/components/base/Icons";
import { TrackPlayerSingleton } from "@/core/trackPlayer";
import { getMusicHistory, musicHistoryVersionAtom } from "@/core/musicHistory";
import { formatPlayCount } from "@/core/utils";
import { useTabSwipe } from "./useTabSwipe";
import SheetTagsPanel from "./SheetTagsPanel";
import MyMusicPage from "@/pages/myMusic";

/**
 * 发现页：参考网易云音乐手机版首页。
 *  - 推荐：快捷入口 + 精选歌单 + 最近在听
 *  - 歌单：标签 + 推荐歌单网格（来自音源插件）
 *  - 排行榜：榜单分组（来自音源插件 getTopLists）
 * 三个子页横向排布做页面缓存：始终挂载，切换 Tab / 跳转详情都不会卸载，
 * 已加载数据与滚动位置原样保留；支持左右滑动切换（useTabSwipe），
 * 排行榜子页左滑跨切到「我的」Tab——轨道末尾常驻「我的」整页面板，
 * 滑动过程实时露出其内容，松手补完成后交接（与「我的」页右滑切回成对），
 * 下拉可手动刷新当前页数据。
 */

/** 子页向父级登记「刷新自己」的函数；传 null 表示注销 */
type RegisterRefresh = (fn: (() => Promise<void>) | null) => void;

const PAGE = "home";
const TABS = [
    { id: "recommend", label: "推荐" },
    { id: "sheets", label: "歌单" },
    { id: "toplist", label: "排行榜" },
] as const;

type HomeTab = (typeof TABS)[number]["id"];

export default function HomePage() {
    const tab = useAtomValue(homeTabAtom);
    const setTab = useSetAtom(homeTabAtom);
    const route = useCurrentRoute();
    const routeActive = route.path === PAGE;
    const tabIndex = Math.max(
        0,
        TABS.findIndex((t) => t.id === tab),
    );
    // 横滑切换 + 红条跟随：手势期间直接写 DOM，确认页变化时由状态驱动补间
    const { panesRef, trackRef, topbarRef, indicatorRef, tabRefs } = useTabSwipe({
        count: TABS.length,
        index: tabIndex,
        onIndexChange: (i) => setTab(TABS[i].id),
        enabled: routeActive,
        // 排行榜左滑跨切到「我的」（末页右侧的跨页面板真实翻页露出内容）；
        // 手势自带滑动，跳过 App 层的 Tab 点击动画
        onCrossSwipe: () => switchTab("mine", { skipSlide: true }),
    });

    return (
        <div className="page home-page">
            {/* 顶部 tab 栏放在 .home-panes 内：排行榜左滑跨页时它与轨道同步平移滑出，
                「我的」面板（含自己的顶栏）从右侧以同一水平线进入，两页完整交接 */}
            <div className="home-panes" ref={panesRef}>
                <div className="home-topbar" ref={topbarRef}>
                    <button className="icon-btn" aria-label="打开侧边栏" onClick={() => openDrawer()}>
                        <IconMenu size={22} />
                    </button>
                    <div className="home-tabs">
                        {TABS.map((t, i) => (
                            <span
                                key={t.id}
                                ref={(el) => {
                                    tabRefs.current[i] = el;
                                }}
                                className={`home-tab ${tab === t.id ? "active" : ""}`}
                                onClick={() => setTab(t.id)}
                            >
                                {t.label}
                            </span>
                        ))}
                        {/* 红条指示器：位置由 useTabSwipe 测量并驱动，随滑动逐帧跟随 */}
                        <span ref={indicatorRef} className="home-tab-indicator" />
                    </div>
                    <button className="icon-btn" aria-label="搜索" onClick={() => navigate("search")}>
                        <IconSearch size={21} />
                    </button>
                </div>

                {/* 三个子页 + 「我的」跨页面板横向排布常驻，切 tab / 手势滑动平移轨道；
                    数据缓存由各自组件内的状态承担。「我的」面板只在排行榜左滑时露出，
                    与路由层的「我的」页内容一致，切换瞬间无缝接管 */}
                <div className="home-panes-track" ref={trackRef}>
                    <RecommendTab
                        goTab={setTab}
                        visible={routeActive}
                        active={tab === "recommend"}
                    />
                    <SheetsTab />
                    <TopListTab />
                    <div className="home-pane mine-cross-pane">
                        <MyMusicPage crossSwipe={false} />
                    </div>
                </div>
            </div>
        </div>
    );
}

function RecommendTab({
    goTab,
    visible,
    active,
}: {
    goTab: (t: HomeTab) => void;
    /** 路由停留在发现页（三个子页横向排布常驻，不再各自显隐） */
    visible: boolean;
    /** 本子页是当前确认的 tab（滑动切换松手后切换） */
    active: boolean;
}) {
    const [history, setHistory] = useState<IMusic.IMusicItem[]>([]);
    const rowRefreshRef = useRef<(() => Promise<void>) | null>(null);

    const loadHistory = useCallback(() => {
        setHistory(
            getMusicHistory()
                .slice(0, 8)
                .map(({ playAt, ...item }: any) => item as IMusic.IMusicItem),
        );
    }, []);

    /* 播放历史的版本号：本地音乐匹配到封面 / 歌词后会刷新历史里的同曲条目。
       播放页是浮层（不切路由），本页的 visible/active 不会变——只靠那两个依赖
       就刷不到刚匹配好的封面，所以把版本号也算进来。 */
    const historyVersion = useAtomValue(musicHistoryVersionAtom);

    // 「最近在听」是本地数据，代价低：每次回到本页（路由或 tab）都同步一次播放记录
    useEffect(() => {
        if (visible && active) {
            loadHistory();
        }
    }, [visible, active, historyVersion, loadHistory]);

    const registerRowRefresh = useCallback<RegisterRefresh>((fn) => {
        rowRefreshRef.current = fn;
    }, []);

    const handleRefresh = useCallback(async () => {
        loadHistory();
        await rowRefreshRef.current?.();
    }, [loadHistory]);

    return (
        <PullToRefresh className="home-pane" onRefresh={handleRefresh}>
            <div className="quick-row">
                <div className="quick-item" onClick={() => navigate("topList")}>
                    <span className="q-icon">
                        <IconToplist size={21} />
                    </span>
                    排行榜
                </div>
                <div className="quick-item" onClick={() => goTab("sheets")}>
                    <span className="q-icon">
                        <IconListMusic size={21} />
                    </span>
                    推荐歌单
                </div>
                <div className="quick-item" onClick={() => navigate("search")}>
                    <span className="q-icon">
                        <IconSearch size={21} />
                    </span>
                    搜索
                </div>
                <div className="quick-item" onClick={() => navigate("history")}>
                    <span className="q-icon">
                        <IconHistory size={21} />
                    </span>
                    历史
                </div>
            </div>

            <RecommendSheetsRow goTab={goTab} registerRefresh={registerRowRefresh} />

            <div className="section-title">
                最近在听
                {history.length > 0 && (
                    <span
                        className="section-more"
                        onClick={() =>
                            TrackPlayerSingleton.playWithReplacePlayList(
                                history[0],
                                history,
                                "home-recent",
                            )
                        }
                    >
                        <IconPlay size={12} />
                        播放全部
                    </span>
                )}
            </div>
            {!history.length ? (
                <div className="empty-tip compact">
                    还没有播放记录
                    <br />
                    去搜索一首歌开始听吧
                </div>
            ) : (
                history.map((item) => (
                    <div
                        key={`${item.platform}-${item.id}`}
                        className="song-row"
                        onClick={() => {
                            const idx = TrackPlayerSingleton.getMusicIndexInPlayList(item);
                            if (idx >= 0) {
                                TrackPlayerSingleton.play(item);
                            } else {
                                TrackPlayerSingleton.playWithReplacePlayList(
                                    item,
                                    history,
                                    "home-recent",
                                );
                            }
                        }}
                    >
                        <Cover src={item.artwork} size={46} radius={8} />
                        <div className="song-row-info">
                            <div className="song-row-title">{item.title}</div>
                            <div className="song-row-sub">
                                {item.artist}
                                {item.album ? ` · ${item.album}` : ""}
                            </div>
                        </div>
                        <span className="song-row-play">
                            <IconPlay size={16} />
                        </span>
                    </div>
                ))
            )}
        </PullToRefresh>
    );
}

/** 推荐 tab 的精选歌单横滑行（取默认标签的第一页，加载中显示骨架屏防跳动，无可用音源时静默隐藏） */
function RecommendSheetsRow({
    goTab,
    registerRefresh,
}: {
    goTab: (t: HomeTab) => void;
    registerRefresh: RegisterRefresh;
}) {
    const [plugins, setPlugins] = useState<SerializedPlugin[] | null>(null);
    const sourceHash = useGlobalSource();
    const [sheets, setSheets] = useState<IMusic.IMusicSheetItemBase[]>([]);
    const [loading, setLoading] = useState(true);
    // 代号守卫：并发/重复触发时只让最新一次的结果生效
    const genRef = useRef(0);

    // 首页是常驻缓存页：插件安装/卸载/启停后重新拉取，新音源无需重启即可用
    const pluginsVersion = usePluginsVersion();
    useEffect(() => {
        getPlugins().then(setPlugins);
    }, [pluginsVersion]);

    const load = useCallback(async () => {
        if (!plugins) {
            return;
        }
        const gen = ++genRef.current;
        const tagCandidates = pickSourcePlugins(
            plugins,
            "getRecommendSheetTags",
            sourceHash,
        );
        if (!tagCandidates.length) {
            setSheets([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        const tagsRes = await tryPluginMethod<any>(tagCandidates, "getRecommendSheetTags");
        if (gen !== genRef.current) {
            return;
        }
        const tags = tagsRes?.data
            ? [
                  ...(tagsRes.data.pinned ?? []),
                  ...(tagsRes.data.data ?? []).flatMap((g: any) => g.data ?? []),
              ].filter((t: any) => t && typeof t === "object")
            : [];
        if (!tags.length) {
            setLoading(false);
            return;
        }
        const sheetCandidates = pickSourcePlugins(
            plugins,
            "getRecommendSheetsByTag",
            sourceHash,
        );
        const res = await tryPluginMethod<any>(sheetCandidates, "getRecommendSheetsByTag", [
            tags[0],
            1,
        ]);
        if (gen !== genRef.current) {
            return;
        }
        if (res?.data?.data) {
            setSheets(
                (res.data.data as IMusic.IMusicSheetItemBase[])
                    .filter((it) => it && typeof it === "object")
                    .slice(0, 12),
            );
        }
        setLoading(false);
    }, [plugins, sourceHash]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        registerRefresh(load);
        return () => registerRefresh(null);
    }, [registerRefresh, load]);

    if (!sheets.length) {
        if (loading) {
            return (
                <>
                    <div className="section-title">精选歌单</div>
                    <SheetHScrollSkeleton count={4} />
                </>
            );
        }
        return null;
    }

    return (
        <>
            <div className="section-title">
                精选歌单
                <span className="section-more" onClick={() => goTab("sheets")}>
                    更多
                </span>
            </div>
            <div className="hscroll">
                {sheets.map((it) => (
                    <div
                        key={`${it.platform}-${it.id}`}
                        className="sheet-card-h"
                        onClick={() => navigate("sheetDetail", { sheetItem: it })}
                    >
                        <Cover src={it.artwork} radius={12} className="sheet-grid-cover">
                            {it.playCount ? (
                                <span className="card-playcount">
                                    <IconHeadphone size={11} />
                                    {formatPlayCount(it.playCount)}
                                </span>
                            ) : null}
                        </Cover>
                        <div className="card-title">{it.title}</div>
                    </div>
                ))}
            </div>
        </>
    );
}

/** 推荐歌单（标签 + 网格） */
function SheetsTab() {
    const [plugins, setPlugins] = useState<SerializedPlugin[] | null>(null);
    const sourceHash = useGlobalSource();
    const [allTags, setAllTags] = useState<any[]>([]);
    // 原始二级分类结构（pinned + 分组），供分类浮窗展示
    const [tagGroups, setTagGroups] = useState<{
        pinned: any[];
        groups: { title?: string; data?: any[] }[];
    } | null>(null);
    const [activeTag, setActiveTag] = useState<any>(null);
    const [sheets, setSheets] = useState<IMusic.IMusicSheetItemBase[]>([]);
    const [page, setPage] = useState(1);
    const [isEnd, setIsEnd] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // 异步流程里读「最新值」用的镜像 ref
    const activeTagRef = useRef<any>(null);
    const hasContentRef = useRef(false);
    const tagsGenRef = useRef(0);
    // 下拉刷新重绑选中标签时置位：activeTag 加载 effect 消费一次并跳过，
    // 首页请求由 handleRefresh 统一发起，避免同一页请求发两遍
    const skipNextFetchRef = useRef(false);
    activeTagRef.current = activeTag;
    hasContentRef.current = sheets.length > 0;
    // 音源切换时清空选中分类：旧 tag 对象属于旧音源，保留会导致
    // 高亮停留在旧分类（新音源恰好有同名分类时）而不是第一个分类，
    // 且分类加载 effect 会先拿旧 tag 发一次错误请求
    const [prevSourceHash, setPrevSourceHash] = useState(sourceHash);
    if (prevSourceHash !== sourceHash) {
        setPrevSourceHash(sourceHash);
        setActiveTag(null);
    }
    // 二级分类浮窗（原版 MusicFree 的 SheetTags 面板）：横滑行右侧「全部」拉起
    const [panelOpen, setPanelOpen] = useState(false);

    // 首页是常驻缓存页：插件安装/卸载/启停后重新拉取，新音源无需重启即可用
    const pluginsVersion = usePluginsVersion();
    useEffect(() => {
        getPlugins().then(setPlugins);
    }, [pluginsVersion]);

    /**
     * 加载标签列表。quiet=true 时由下拉刷新触发：保留旧列表与错误态之外的一切，
     * 刷新失败不清空已缓存内容，由调用方提示。
     * 选中标签在新列表里仍存在时保持不变（刷新不打断用户的选择）。
     */
    const loadTags = useCallback(
        async (quiet = false): Promise<boolean> => {
            if (!plugins) {
                return false;
            }
            const gen = ++tagsGenRef.current;
            if (!quiet) {
                setLoading(true);
                setError(null);
                setSheets([]);
                setPage(1);
                setIsEnd(false);
            }
            const candidates = pickSourcePlugins(plugins, "getRecommendSheetTags", sourceHash);
            const res = await tryPluginMethod<any>(candidates, "getRecommendSheetTags");
            if (gen !== tagsGenRef.current) {
                return false;
            }
            if (res?.data) {
                // 插件数据不完全可信：过滤掉 null / 非对象条目，避免渲染时读属性崩溃
                const tags = [
                    ...(res.data.pinned ?? []),
                    ...(res.data.data ?? []).flatMap((g: any) => g.data ?? []),
                ].filter((t: any) => t && typeof t === "object");
                setAllTags(tags);
                setTagGroups({
                    pinned: (res.data.pinned ?? []).filter(
                        (t: any) => t && typeof t === "object",
                    ),
                    groups: res.data.data ?? [],
                });
                // 选中标签在新列表里仍存在时改绑到新列表对象（按 title+id 精确匹配，
                // 退回按 title）：chips 渲染的是新对象而高亮按引用比较，沿用旧对象
                // 会让刷新后的分类全部失去选中态
                const prevTag = activeTagRef.current;
                const nextTag = prevTag
                    ? tags.find((t: any) => t.title === prevTag.title && t.id === prevTag.id) ??
                      tags.find((t: any) => t.title === prevTag.title) ??
                      tags[0] ??
                      null
                    : tags[0] ?? null;
                if (quiet && nextTag && nextTag !== prevTag) {
                    skipNextFetchRef.current = true;
                }
                activeTagRef.current = nextTag;
                setActiveTag(nextTag);
                if (!nextTag) {
                    // 没有任何可用标签：不会有后续加载，停掉初始 loading
                    if (!quiet) {
                        setLoading(false);
                    }
                }
                return true;
            }
            if (!quiet || !hasContentRef.current) {
                setAllTags([]);
                setTagGroups(null);
                setError(
                    candidates.length
                        ? "音源加载失败，试试切换音源"
                        : "还没有支持推荐歌单的音源，先去「我的 → 插件管理」安装一个吧",
                );
                if (!quiet) {
                    setLoading(false);
                }
            }
            return false;
        },
        [plugins, sourceHash],
    );

    const fetchSheets = useCallback(
        async (tag: any, pageNum: number, replace: boolean, keepOnError = false) => {
            replace ? setLoading(true) : setLoadingMore(true);
            const candidates = pickSourcePlugins(
                plugins ?? [],
                "getRecommendSheetsByTag",
                sourceHash,
            );
            const res = await tryPluginMethod<any>(candidates, "getRecommendSheetsByTag", [
                tag,
                pageNum,
            ]);
            if (res?.data?.data) {
                const fresh = (res.data.data as IMusic.IMusicSheetItemBase[]).filter(
                    (it) => it && typeof it === "object",
                );
                setSheets((prev) => {
                    if (replace) {
                        return fresh;
                    }
                    const seen = new Set(prev.map((it) => `${it.platform}-${it.id}`));
                    return [...prev, ...fresh.filter((it) => !seen.has(`${it.platform}-${it.id}`))];
                });
                setIsEnd(!!res.data.isEnd || !fresh.length);
            } else if (keepOnError) {
                // 下拉刷新失败：保留旧列表与分页状态，不打断浏览
                setLoading(false);
                setLoadingMore(false);
                return false;
            } else {
                if (replace) {
                    setSheets([]);
                }
                setIsEnd(true);
                if (replace && !candidates.length) {
                    setError("当前音源不支持推荐歌单");
                }
            }
            setLoading(false);
            setLoadingMore(false);
            return true;
        },
        [plugins, sourceHash],
    );

    // activeTag 变化 / 下拉刷新 / 音源切换（fetchSheets 身份变化）都会重拉第一页
    useEffect(() => {
        if (activeTag === null) {
            return;
        }
        if (skipNextFetchRef.current) {
            skipNextFetchRef.current = false;
            return;
        }
        fetchSheets(activeTag, 1, true);
    }, [activeTag, fetchSheets]);

    const handleRefresh = useCallback(async () => {
        const tagsOk = await loadTags(true);
        const sheetsOk = await fetchSheets(activeTagRef.current, 1, true, true);
        if (!tagsOk || !sheetsOk) {
            showToast("刷新失败，请检查网络后重试", 2000);
        }
    }, [loadTags, fetchSheets]);

    // 触底加载更多
    const loadMore = useCallback(() => {
        if (isEnd || loadingMore || loading || !activeTag) {
            return;
        }
        const next = page + 1;
        setPage(next);
        void fetchSheets(activeTag, next, false);
    }, [isEnd, loadingMore, loading, page, activeTag, fetchSheets]);

    // 首次挂载 / 音源变化时加载标签（页面缓存后只发生一次，之后靠下拉刷新）
    useEffect(() => {
        loadTags();
    }, [loadTags]);

    return (
        <PullToRefresh className="home-pane" onRefresh={handleRefresh}>
            <div className="section-title compact">推荐歌单</div>
            {allTags.length > 0 && (
                <div className="sheet-tags-bar">
                    <div className="sheet-tags-scroll">
                        {allTags.map((tag: any, idx: number) => (
                            <span
                                key={idx}
                                className={`sheet-tag ${activeTag === tag ? "active" : ""}`}
                                onClick={() => setActiveTag(tag)}
                            >
                                {tag.title}
                            </span>
                        ))}
                    </div>
                    <button
                        className="sheet-tag-all"
                        onClick={() => setPanelOpen(true)}
                    >
                        全部
                        <IconChevronDown size={12} strokeWidth={2.4} />
                    </button>
                </div>
            )}
            {error ? (
                <div className="error-tip">
                    <span>{error}</span>
                    <button className="pill" onClick={() => void loadTags()}>
                        重新加载
                    </button>
                </div>
            ) : loading && !sheets.length ? (
                <SheetGridSkeleton count={9} />
            ) : sheets.length ? (
                <>
                    <div className="sheet-grid">
                        {sheets.map((it) => (
                            <SheetGridCard key={`${it.platform}-${it.id}`} item={it} />
                        ))}
                    </div>
                    <AutoLoadMore
                        onLoadMore={loadMore}
                        loadingMore={loadingMore}
                        hasMore={!isEnd && sheets.length > 0}
                        itemsLength={sheets.length}
                        showEndTip={sheets.length > 6}
                    />
                </>
            ) : (
                <div className="empty-tip">暂无推荐歌单</div>
            )}
            <SheetTagsPanel
                open={panelOpen}
                tagGroups={tagGroups}
                activeTag={activeTag}
                onPick={(tag) => {
                    setActiveTag(tag);
                    setPanelOpen(false);
                }}
                onClose={() => setPanelOpen(false)}
            />
        </PullToRefresh>
    );
}

function SheetGridCard({ item }: { item: IMusic.IMusicSheetItemBase }) {
    return (
        <div
            className="sheet-card-h"
            onClick={() => navigate("sheetDetail", { sheetItem: item })}
        >
            <Cover src={item.artwork} radius={12} className="sheet-grid-cover">
                {item.playCount ? (
                    <span className="card-playcount">
                        <IconHeadphone size={11} />
                        {formatPlayCount(item.playCount)}
                    </span>
                ) : null}
            </Cover>
            <div className="card-title">{item.title}</div>
        </div>
    );
}

/** 排行榜 */
function TopListTab() {
    const [plugins, setPlugins] = useState<SerializedPlugin[] | null>(null);
    const sourceHash = useGlobalSource();
    const [groups, setGroups] = useState<{ title: string; data: IMusic.IMusicSheetItemBase[] }[]>(
        [],
    );
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const genRef = useRef(0);
    const hasContentRef = useRef(false);
    hasContentRef.current = groups.length > 0;

    // 首页是常驻缓存页：插件安装/卸载/启停后重新拉取，新音源无需重启即可用
    const pluginsVersion = usePluginsVersion();
    useEffect(() => {
        getPlugins().then(setPlugins);
    }, [pluginsVersion]);

    const load = useCallback(async () => {
        if (!plugins) {
            return;
        }
        const gen = ++genRef.current;
        setLoading(true);
        setError(null);
        const candidates = pickSourcePlugins(plugins, "getTopLists", sourceHash);
        const res = await tryPluginMethod<any>(candidates, "getTopLists");
        if (gen !== genRef.current) {
            return;
        }
        const raw = res?.data;
        // 兼容两种结构：[{title, data:[...]}] 分组形态 或 平铺榜单数组
        const normalized: { title: string; data: IMusic.IMusicSheetItemBase[] }[] = [];
        if (Array.isArray(raw)) {
            const flat: IMusic.IMusicSheetItemBase[] = [];
            for (const g of raw) {
                if (Array.isArray(g?.data)) {
                    normalized.push({
                        title: g.title ?? "榜单",
                        data: g.data.filter((it: any) => it && typeof it === "object"),
                    });
                } else if (g?.id !== undefined) {
                    flat.push(g);
                }
            }
            if (!normalized.length && flat.length) {
                normalized.push({ title: "榜单", data: flat });
            }
        }
        if (normalized.length) {
            setGroups(normalized);
        } else if (!hasContentRef.current) {
            // 没有旧数据可保：按首次加载失败展示错误
            setGroups([]);
            setError(candidates.length ? "榜单加载失败" : "还没有支持排行榜的音源");
        } else {
            // 下拉刷新失败：保留旧数据，提示后原样展示
            showToast("榜单刷新失败，请稍后重试", 2000);
        }
        setLoading(false);
    }, [plugins, sourceHash]);

    useEffect(() => {
        load();
    }, [load]);

    return (
        <PullToRefresh className="home-pane" onRefresh={load}>
            <div className="section-title compact">排行榜</div>
            {error ? (
                <div className="error-tip">
                    <span>{error}</span>
                    <button className="pill" onClick={() => void load()}>
                        重新加载
                    </button>
                </div>
            ) : loading && !groups.length ? (
                <>
                    <div className="section-title sub">精选榜单</div>
                    <SheetHScrollSkeleton count={4} />
                    <div className="section-title sub">更多榜单</div>
                    <SheetHScrollSkeleton count={4} />
                </>
            ) : (
                groups.map((g, gi) => (
                    <div key={gi}>
                        {g.title && <div className="section-title sub">{g.title}</div>}
                        <div className="hscroll">
                            {g.data.map((it) => (
                                <div
                                    key={`${it.platform}-${it.id}`}
                                    className="sheet-card-h"
                                    onClick={() => navigate("topListDetail", { topListItem: it })}
                                >
                                    <Cover src={it.artwork} radius={12} className="sheet-grid-cover">
                                        {it.playCount ? (
                                            <span className="card-playcount">
                                                <IconHeadphone size={11} />
                                                {formatPlayCount(it.playCount)}
                                            </span>
                                        ) : null}
                                    </Cover>
                                    <div className="card-title">{it.title}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                ))
            )}
        </PullToRefresh>
    );
}
