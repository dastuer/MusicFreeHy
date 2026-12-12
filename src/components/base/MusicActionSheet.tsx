import { useAtomValue } from "jotai";
import { musicActionAtom, closeMusicActions } from "@/core/uiAtoms";
import { useBackLayer } from "@/core/systemBack";

/** 歌曲长按/更多操作：底部弹出的动作面板 */
export default function MusicActionSheet() {
    const state = useAtomValue(musicActionAtom);

    useBackLayer(!!state, "music-actions", closeMusicActions);

    if (!state) {
        return null;
    }
    return (
        <div className="sheet-mask" onClick={() => closeMusicActions()}>
            <div
                className="action-sheet"
                role="dialog"
                aria-modal="true"
                aria-label={state.title ?? state.musicItem.title}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <div className="action-sheet-song">
                    <div className="action-sheet-song-title">
                        {state.title ?? state.musicItem.title}
                    </div>
                    {(state.subtitle ?? state.musicItem.artist) && (
                        <div className="action-sheet-song-artist">
                            {state.subtitle ?? state.musicItem.artist}
                        </div>
                    )}
                </div>
                <div className="action-sheet-list">
                    {state.actions.map((action, idx) => {
                        const Icon = action.icon;
                        return (
                            <button
                                key={idx}
                                className={`action-sheet-item${action.danger ? " danger" : ""}`}
                                onClick={() => {
                                    closeMusicActions();
                                    action.onClick();
                                }}
                            >
                                {Icon ? <Icon size={18} strokeWidth={1.8} /> : null}
                                <span>{action.label}</span>
                            </button>
                        );
                    })}
                </div>
                <button className="action-sheet-cancel" onClick={() => closeMusicActions()}>
                    取消
                </button>
            </div>
        </div>
    );
}
