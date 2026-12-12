import { useState } from "react";
import { IconMusic } from "./Icons";

/**
 * 媒体封面：加载失败或无图时显示占位（默认音符，可通过 fallback 自定义）；
 * children 用于角标/按钮等覆盖层。
 */
export default function Cover({
    src,
    size,
    className = "",
    radius,
    fallbackSize,
    fallback,
    eager = false,
    children,
}: {
    src?: string;
    size?: number | string;
    className?: string;
    radius?: number | string;
    fallbackSize?: number;
    fallback?: React.ReactNode;
    eager?: boolean;
    children?: React.ReactNode;
}) {
    /* 记住的是「哪个地址失败了」，不是一个布尔：
       本地音乐匹配到封面、或重新匹配覆盖了同一路径的文件后 src 会换成新地址，
       这时必须重新尝试加载，否则这一格会永远停在占位音符上
       （播放条、最近在听、播放历史都因此看不见刚匹配好的封面）。 */
    const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
    const showFallback = !src || failedSrc === src;
    return (
        <div
            className={`cover ${showFallback ? "cover-fallback" : ""} ${className}`}
            style={{
                width: size,
                height: size,
                borderRadius: radius,
            }}
        >
            {!showFallback ? (
                <img
                    src={src}
                    loading={eager ? undefined : "lazy"}
                    onError={() => setFailedSrc(src)}
                    alt=""
                    draggable={false}
                />
            ) : fallback !== undefined ? (
                fallback
            ) : (
                <IconMusic size={fallbackSize ?? 24} strokeWidth={1.6} />
            )}
            {children}
        </div>
    );
}
