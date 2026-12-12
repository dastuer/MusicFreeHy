import { IconDiscover, IconMusic } from "@/components/base/Icons";
import { useLiquidGlass } from "@/components/base/LiquidGlass";
import { useActiveTab, switchTab, type TabId } from "@/core/router";

const TABS: { id: TabId; label: string; icon: (p: { size?: number }) => JSX.Element }[] = [
    { id: "discover", label: "发现", icon: IconDiscover },
    { id: "mine", label: "我的", icon: IconMusic },
];

/** 底部悬浮居中短胶囊导航栏（液态玻璃 + 弹性滑动指示气泡） */
export default function TabBar() {
    const active = useActiveTab();
    const activeIndex = active === "mine" ? 1 : 0;
    const glass = useLiquidGlass<HTMLDivElement>({
        radius: 27,
        bezel: 17,
        scale: 26,
    });

    return (
        <nav className="tab-bar-wrap" aria-label="主导航">
            {glass.filterNode}
            <div className={`tab-bar ${glass.className}`} ref={glass.ref} style={glass.style}>
                <span
                    className={`tab-indicator${activeIndex === 1 ? " is-right" : ""}`}
                    aria-hidden="true"
                />
                {TABS.map((tab) => {
                    const isActive = active === tab.id;
                    return (
                        <button
                            key={tab.id}
                            className={`tab-item${isActive ? " active" : ""}`}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => switchTab(tab.id)}
                        >
                            <span className="tab-icon">
                                <tab.icon size={20} />
                            </span>
                            <span>{tab.label}</span>
                        </button>
                    );
                })}
            </div>
        </nav>
    );
}
