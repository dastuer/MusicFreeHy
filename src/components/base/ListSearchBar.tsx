import { useEffect, useRef, useState } from "react";
import { useBackLayer } from "@/core/systemBack";
import { IconClose, IconSearch } from "./Icons";
import type { ListSearch } from "@/hooks/useListSearch";

/**
 * 列表页局部搜索框：覆盖在页面顶栏上（CSS 负 margin 上移叠住 sub-header）。
 * 详情页（带 .detail-hero 负 margin）应传 hideEmptyTip，并在列表区用 <ListSearchEmpty />
 * 展示无结果提示，避免被 hero 背景盖住。
 */
export default function ListSearchBar({
    search,
    placeholder = "搜索歌曲 / 歌手 / 专辑",
    hideEmptyTip = false,
}: {
    search: ListSearch;
    placeholder?: string;
    hideEmptyTip?: boolean;
}) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [backReady, setBackReady] = useState(false);

    useEffect(() => {
        const t = window.setTimeout(() => inputRef.current?.focus(), 150);
        return () => window.clearTimeout(t);
    }, []);

    useEffect(() => {
        const t = window.setTimeout(() => setBackReady(true), 0);
        return () => window.clearTimeout(t);
    }, []);

    useBackLayer(backReady, "list-search", search.close);

    return (
        <>
            <div className="list-search-bar">
                <div className="search-input-wrap">
                    <IconSearch size={16} />
                    <input
                        ref={inputRef}
                        value={search.query}
                        placeholder={placeholder}
                        onChange={(e) => search.setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                (e.target as HTMLInputElement).blur();
                            }
                        }}
                        enterKeyHint="search"
                    />
                    {search.query && (
                        <button
                            className="ls-clear"
                            aria-label="清空"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => search.setQuery("")}
                            title="清空"
                        >
                            <IconClose size={12} />
                        </button>
                    )}
                </div>
                <button className="ls-cancel" onClick={search.close}>
                    取消
                </button>
            </div>
            {!hideEmptyTip && <ListSearchEmpty search={search} />}
        </>
    );
}

/** 局部搜索无结果提示：放在内容区中，避免与详情页 hero / 进度栏重叠 */
export function ListSearchEmpty({ search }: { search: ListSearch }) {
    if (!search.active || search.matchCount > 0) {
        return null;
    }
    return <div className="empty-tip">没有找到「{search.query.trim()}」相关的歌曲</div>;
}
