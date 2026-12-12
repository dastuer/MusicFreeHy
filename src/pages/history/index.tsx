import { useAtomValue } from "jotai";
import { goBack } from "@/core/router";
import {
    getMusicHistory,
    clearMusicHistory,
    musicHistoryVersionAtom,
    type HistoryItem,
} from "@/core/musicHistory";
import { openConfirm, showToast } from "@/core/uiAtoms";
import MusicList from "@/components/base/MusicList";
import ListSearchBar from "@/components/base/ListSearchBar";
import { useListSearch } from "@/hooks/useListSearch";
import { IconBack, IconSearch, IconTrash } from "@/components/base/Icons";

/** 播放历史页 */
export default function HistoryPage() {
    useAtomValue(musicHistoryVersionAtom);
    const history: HistoryItem[] = getMusicHistory();
    const musicList = history.map(({ playAt, ...item }: any) => item);

    const search = useListSearch(musicList);
    const viewList = search.active ? search.filtered : musicList;

    return (
        <div className="page">
            <div className="sub-header">
                <button className="icon-btn" aria-label="返回" onClick={() => goBack()}>
                    <IconBack size={22} />
                </button>
                <span className="sub-header-title">播放历史</span>
                <div className="sub-header-actions">
                    <button
                        className="icon-btn"
                        aria-label="搜索历史"
                        onClick={() => (search.open ? search.close() : search.setOpen(true))}
                        title="搜索历史"
                    >
                        <IconSearch size={20} />
                    </button>
                    <button
                        className="icon-btn"
                        aria-label="清空播放历史"
                        disabled={!history.length}
                        onClick={() => {
                            openConfirm({
                                title: "清空播放历史",
                                message: `确定清空全部 ${history.length} 条播放记录吗？`,
                                confirmText: "清空",
                                danger: true,
                                onConfirm: () => {
                                    clearMusicHistory();
                                    showToast("已清空播放历史");
                                },
                            });
                        }}
                    >
                        <IconTrash size={19} />
                    </button>
                </div>
            </div>
            {search.open && <ListSearchBar search={search} placeholder="搜索历史记录" />}
            {musicList.length ? (
                <MusicList musicList={viewList} listId="history" />
            ) : (
                <div className="empty-tip">还没有播放记录</div>
            )}
        </div>
    );
}
