import { useId, useLayoutEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/**
 * 液态玻璃（Liquid Glass）光学折射引擎（方案 A + B 渐进增强）：
 *  - 方案 A（全平台基准）：CSS 多层菲涅尔高光描边 + 通透高饱和毛玻璃；
 *  - 方案 B（Chromium 渐进增强）：按胶囊实测尺寸生成圆角矩形有向距离场（SDF）法线位移贴图，
 *    通过 SVG `<feDisplacementMap>` 挂入 `backdrop-filter: url(#id)`，让滚过胶囊边缘的封面与文字
 *    呈现真实的凸透镜边缘弯曲折射，同时保持中心文字区清晰稳定、不偏移、不越界采样。
 */

let cachedRefractSupport: boolean | null = null;

/**
 * 仅真正的 Blink / Chromium 内核（Android WebView / Chrome / Edge）支持在 backdrop-filter
 * 中对实时背景执行 SVG 位移折射。iOS WebKit（含 CriOS / WKWebView）与 Firefox 会忽略或
 * 丢弃包含 url() 的整条 backdrop-filter，故探测为 false 时自动无损回退到方案 A。
 */
export function supportsSvgBackdropRefraction(): boolean {
    if (cachedRefractSupport !== null) {
        return cachedRefractSupport;
    }
    if (typeof window === "undefined" || typeof CSS === "undefined") {
        cachedRefractSupport = false;
        return false;
    }
    const ua = navigator.userAgent || "";
    const isIOS =
        /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isChromium =
        !isIOS &&
        !/Firefox\//.test(ua) &&
        (/Chrome\/|Chromium\/|Android.*AppleWebKit/.test(ua) || Boolean((window as any).chrome));
    cachedRefractSupport = isChromium && CSS.supports("backdrop-filter", "blur(8px)");
    return cachedRefractSupport;
}

const MAX_CACHE = 16;
const dispMapCache = new Map<string, string>();

/**
 * 生成圆角胶囊的凸面光学折射位移贴图（PNG Data URL）：
 *  - R 通道编码 X 轴位移，G 通道编码 Y 轴位移，128 表示 0 位移（需配合 color-interpolation-filters="sRGB"）；
 *  - 仅在外缘 bezel 弧面带内施加向内（-normal）凸面透镜位移，边缘处折射最强，平滑衰减至 0，
 *    既呈现水滴状边缘弧面折射，又确保永不采到元素边界外且中心文字区零失真。
 */
function buildPillDisplacementMap(
    width: number,
    height: number,
    radius: number,
    bezel: number,
): string {
    const w = Math.max(32, Math.round(width));
    const h = Math.max(24, Math.round(height));
    const r = Math.min(radius, w / 2, h / 2);
    const b = Math.min(bezel, r * 0.92);
    const key = `${w}x${h}x${Math.round(r)}x${Math.round(b)}`;
    const cached = dispMapCache.get(key);
    if (cached) {
        return cached;
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        return "";
    }

    const img = ctx.createImageData(w, h);
    const data = img.data;
    const cx = w / 2;
    const cy = h / 2;
    const bx = Math.max(0, cx - r);
    const by = Math.max(0, cy - r);

    for (let y = 0; y < h; y++) {
        const py = y + 0.5 - cy;
        const ay = Math.abs(py);
        const qy = ay - by;
        const sy = py < 0 ? -1 : 1;

        for (let x = 0; x < w; x++) {
            const px = x + 0.5 - cx;
            const ax = Math.abs(px);
            const qx = ax - bx;
            const sx = px < 0 ? -1 : 1;

            // 圆角矩形有向距离（胶囊内部 d < 0，边缘 d = 0）
            const ox = qx > 0 ? qx : 0;
            const oy = qy > 0 ? qy : 0;
            const d = Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
            const edgeDist = -d;

            let dx = 0;
            let dy = 0;

            if (edgeDist < b) {
                // 归一化弧面深度 t ∈ [0, 1]：t = 0 在外沿，t = 1 进入中心平坦区
                const t = edgeDist <= 0 ? 0 : edgeDist / b;
                // (1 - t)^2 保证在 t = 1 处值与斜率同为 0（C1 连续，无接缝硬线）
                const mag = (1 - t) * (1 - t);

                // 计算向外的单位法线，再取反得到向内（凸面汇聚）的采样偏移
                let nx = 0;
                let ny = 0;
                if (qx > 0 || qy > 0) {
                    const len = Math.hypot(ox, oy) || 1;
                    nx = (ox / len) * sx;
                    ny = (oy / len) * sy;
                } else if (qx > qy) {
                    nx = sx;
                } else {
                    ny = sy;
                }

                dx = -nx * mag;
                dy = -ny * mag;
            }

            const idx = (y * w + x) * 4;
            data[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
            data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
            data[idx + 2] = 128;
            data[idx + 3] = 255;
        }
    }

    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL("image/png");

    if (dispMapCache.size >= MAX_CACHE) {
        const firstKey = dispMapCache.keys().next().value;
        if (firstKey !== undefined) {
            dispMapCache.delete(firstKey);
        }
    }
    dispMapCache.set(key, url);
    return url;
}

export interface ILiquidGlassOptions {
    /** 胶囊圆角（CSS 像素） */
    radius: number;
    /** 边缘弧面折射带宽度（CSS 像素），默认 17 */
    bezel?: number;
    /** 最大位移尺度（feDisplacementMap scale，最大实际像素位移约 scale / 2），默认 22 */
    scale?: number;
}

export interface ILiquidGlassResult<T extends HTMLElement> {
    /** 回调 ref：支持条件挂载（如 MiniPlayer 从空到有歌再显隐）时自动重新测量并绑定 ResizeObserver */
    ref: (node: T | null) => void;
    /** 挂到目标元素上的类名（含 liquid-glass 及折射就绪时的 has-refract） */
    className: string;
    /** 注入 `--lg-filter` 变量的内联样式（无折射时为 undefined） */
    style?: CSSProperties;
    /** 对应的隐藏 SVG filter 节点（需渲染在 DOM 中，不能 display:none） */
    filterNode: ReactNode;
}

export function useLiquidGlass<T extends HTMLElement>({
    radius,
    bezel = 17,
    scale = 22,
}: ILiquidGlassOptions): ILiquidGlassResult<T> {
    const rawId = useId();
    const filterId = `lg-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const [el, setEl] = useState<T | null>(null);
    const enabled = supportsSvgBackdropRefraction();
    const [mapUrl, setMapUrl] = useState("");

    useLayoutEffect(() => {
        if (!enabled || !el) {
            return;
        }

        let lastW = 0;
        let lastH = 0;
        const update = () => {
            const w = Math.round(el.offsetWidth);
            const h = Math.round(el.offsetHeight);
            if (w < 32 || h < 24 || (w === lastW && h === lastH)) {
                return;
            }
            lastW = w;
            lastH = h;
            setMapUrl(buildPillDisplacementMap(w, h, radius, bezel));
        };

        update();

        if (typeof ResizeObserver === "undefined") {
            return;
        }
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, [enabled, el, radius, bezel]);

    const ready = enabled && Boolean(mapUrl);

    const filterNode = ready ? (
        <svg className="lg-filter-svg" aria-hidden="true">
            <defs>
                <filter
                    id={filterId}
                    x="0%"
                    y="0%"
                    width="100%"
                    height="100%"
                    colorInterpolationFilters="sRGB"
                >
                    <feImage
                        href={mapUrl}
                        x="0"
                        y="0"
                        width="100%"
                        height="100%"
                        preserveAspectRatio="none"
                        result="dispMap"
                    />
                    <feDisplacementMap
                        in="SourceGraphic"
                        in2="dispMap"
                        scale={scale}
                        xChannelSelector="R"
                        yChannelSelector="G"
                    />
                </filter>
            </defs>
        </svg>
    ) : null;

    return {
        ref: setEl,
        className: ready ? "liquid-glass has-refract" : "liquid-glass",
        style: ready ? ({ "--lg-filter": `url(#${filterId})` } as CSSProperties) : undefined,
        filterNode,
    };
}
