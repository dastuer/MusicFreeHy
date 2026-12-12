import { useAtomValue } from "jotai";
import { sourceSelectOpenAtom, closeSourceSelect } from "@/core/uiAtoms";
import {
    useGlobalSource,
    useUsablePlugins,
    useDefaultPluginHash,
    setGlobalSource,
    AUTO_SOURCE,
} from "@/core/mediaSource";
import { useBackLayer } from "@/core/systemBack";
import { IconCheck } from "./Icons";

/**
 * 音源设置底部面板：「我的 → 音源设置」与首页侧边栏统一入口。
 * 点行切换全局音源，所有页面立即生效；
 * 默认音源（冷启动时优先使用，失败自动降级）在「插件管理」里设置。
 */
export default function SourceSelectSheet() {
    const open = useAtomValue(sourceSelectOpenAtom);
    const current = useGlobalSource();
    const plugins = useUsablePlugins();
    const defaultHash = useDefaultPluginHash();

    useBackLayer(open, "source-select", closeSourceSelect);

    if (!open) {
        return null;
    }

    const select = (hash: string) => {
        setGlobalSource(hash);
        closeSourceSelect();
    };

    return (
        <div className="sheet-mask" onClick={() => closeSourceSelect()}>
            <div
                className="add-sheet-panel"
                role="dialog"
                aria-modal="true"
                aria-label="选择音源"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sheet-handle" />
                <div className="add-sheet-header">选择音源</div>
                <div className="add-sheet-list">
                    <button
                        className={`add-sheet-row${current === AUTO_SOURCE ? " active" : ""}`}
                        onClick={() => select(AUTO_SOURCE)}
                    >
                        <div className="add-sheet-row-info">
                            <div className="add-sheet-row-title">自动</div>
                        </div>
                        {current === AUTO_SOURCE && (
                            <span className="source-select-check">
                                <IconCheck size={17} />
                            </span>
                        )}
                    </button>
                    {plugins.map((p) => {
                        const active = current === p.hash;
                        return (
                            <button
                                key={p.hash}
                                className={`add-sheet-row${active ? " active" : ""}`}
                                onClick={() => select(p.hash)}
                            >
                                <div className="add-sheet-row-info">
                                    <div className="add-sheet-row-title">
                                        {p.name}
                                        {defaultHash === p.hash && (
                                            <span className="plugin-badge primary">默认</span>
                                        )}
                                    </div>
                                </div>
                                {active && (
                                    <span className="source-select-check">
                                        <IconCheck size={17} />
                                    </span>
                                )}
                            </button>
                        );
                    })}
                    {!plugins.length && (
                        <div className="source-select-empty">
                            还没有可用音源，先到「插件管理」安装插件
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
