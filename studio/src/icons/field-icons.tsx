import { useSyncExternalStore, type ReactNode, type SVGProps } from 'react';

/**
 * 创作家定制图标（PLAN §2.5）：索引卡、资料夹、稿纸、便笺；不再画签孔和线绳。
 * 功能图标仍用 24 网格、1.75 线宽、currentColor；目录字形取批准样稿的 20×16 几何。
 * 标志与字标保持方案 A「原点」，通用动作仍用 lucide-react。
 */
export interface FieldIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
  /** 有意义的图标写 title；装饰性图标省略，自动 aria-hidden。 */
  title?: string;
}

function Glyph({ size = 16, title, strokeWidth = 1.75, children, ...rest }: FieldIconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
      {...rest}
    >
      {children}
    </svg>
  );
}

/**
 * 标志「原点」（2026-10-07 起，DESIGN_SYSTEM.md §9）：一张墨色方纸，左下角一枚朱点，纸在朱点处让出一段以朱点为圆心的圆弧。
 * 墨跟随文字色（currentColor），朱点读 --brand-dot；没有这个令牌时退回文字色，就是单色版。
 * 几何取自品牌稿逐尺寸整数表（A_TABLE）：
 * 16、24、32 是品牌给的 mark-16 / mark-24 / mark-32；28 用同表外框 24 那一套（纸边 19、朱点 5、让位 8），居中放进 28 画布。
 * 125% / 150% 缩放下换成按设备像素画的版本（viewBox 就是设备像素），纸边仍落在整数设备像素上；
 * 前提是标志框的左上角本身在整数设备像素上（侧栏、窄轨、欢迎页的位置都取 4 的倍数，见 §9）。其他尺寸和缩放用最接近的一套缩放。
 */
export type MarkSpec = { n: number; x: number; y: number; s: number; r: number; R: number };
const MARK_SPECS: Record<string, MarkSpec> = {
  // n 画布边长；(x, y) 纸的左上角 = 朱点圆心的 x；s 纸边；r 朱点半径；R 让位半径（圆心同朱点）。
  '16': { n: 16, x: 4, y: 1, s: 11, r: 3, R: 5 },           // mark-16
  '24': { n: 24, x: 6, y: 2, s: 16, r: 4, R: 6.4 },         // mark-24 主版
  '28': { n: 28, x: 7, y: 2, s: 19, r: 5, R: 8 },           // A_TABLE 外框 24
  '32': { n: 32, x: 8, y: 2, s: 22, r: 6, R: 9 },           // mark-32
  '24@1.25': { n: 30, x: 8, y: 3, s: 19, r: 5, R: 8 },      // mark-24@1.25x（30 设备像素）
  '24@1.5': { n: 36, x: 9, y: 3, s: 24, r: 6, R: 9.5 },     // mark-24@1.5x（36 设备像素）
  '28@1.25': { n: 35, x: 8, y: 3, s: 24, r: 6, R: 9.5 },    // A_TABLE 外框 30，放进 35 设备像素（左 2、上 3）
  '28@1.5': { n: 42, x: 10, y: 3, s: 29, r: 7, R: 11.5 },   // 按同表规则补的外框 36（纸 29、朱点 7、让位 11.5），四周各留 3
};
const markGrid = (size: number) => (size <= 20 ? 16 : size <= 26 ? 24 : size <= 30 ? 28 : 32);
const dprKey = (dpr: number) => (Math.abs(dpr - 1.25) < .01 ? '@1.25' : Math.abs(dpr - 1.5) < .01 ? '@1.5' : '');
export function markSpec(size: number, dpr: number): MarkSpec {
  const grid = markGrid(size);
  return (grid === size && MARK_SPECS[`${grid}${dprKey(dpr)}`]) || MARK_SPECS[grid];
}

/** 纸的轮廓：方纸，左下角让出以朱点为圆心、半径 R 的圆弧。 */
export const markPath = ({ x, y, s, R }: MarkSpec) => `M${x} ${y}H${x + s}V${y + s}H${x + R}A${R} ${R} 0 0 0 ${x} ${y + s - R}Z`;

/** 朱点在标志框里的位置（CSS 像素），给欢迎页线绳找起点用。 */
export function markDot(size: number, dpr: number): { cx: number; cy: number; r: number } {
  const { n, x, y, s, r } = markSpec(size, dpr);
  return { cx: x * size / n, cy: (y + s) * size / n, r: r * size / n };
}

const currentDpr = () => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
function subscribeDpr(onChange: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  let query: MediaQueryList | null = null;
  const listen = () => {
    query?.removeEventListener('change', changed);
    query = window.matchMedia(`(resolution: ${currentDpr()}dppx)`);
    query.addEventListener('change', changed);
  };
  function changed() { listen(); onChange(); }
  listen();
  return () => query?.removeEventListener('change', changed);
}
/** 当前设备像素比（系统缩放或页面缩放改变时跟着变）；服务端渲染和测试里是 1。 */
export const useDevicePixelRatio = () => useSyncExternalStore(subscribeDpr, currentDpr, () => 1);

/** 标志「焦框视界」：象牙白取景框四角（currentColor）与核心霓虹绿播放棱镜（--selection-ring）。 */
export const BRAND_MARK_FRAME_PATHS = [
  'M3.5 8.5V5.5a2 2 0 0 1 2-2h3',
  'M15.5 3.5h3a2 2 0 0 1 2 2v3',
  'M20.5 15.5v3a2 2 0 0 1-2 2h-3',
  'M8.5 20.5h-3a2 2 0 0 1-2-2v-3',
] as const;

export const BRAND_MARK_PRISM_PATH = 'M9.6 8.55a1 1 0 0 1 1.5-.86l5.65 3.45a1 1 0 0 1 0 1.72l-5.65 3.45a1 1 0 0 1-1.5-.86V8.55Z';

export function MarkIcon({ size = 24, title, ...rest }: FieldIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      focusable="false"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
      {...rest}
    >
      <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        {BRAND_MARK_FRAME_PATHS.map((d, index) => <path key={index} d={d} />)}
      </g>
      <path d={BRAND_MARK_PRISM_PATH} style={{ fill: 'var(--selection-ring, currentColor)' }} />
    </svg>
  );
}

/** 字标“创作家”：无衬线字形，跟随全局 --font-ui。 */
export function Wordmark({ height = 17, title = '创作家', className, style }: Omit<FieldIconProps, 'size'> & { height?: number }) {
  return (
    <span
      className={className}
      aria-label={title}
      style={{
        display: 'inline-block',
        fontFamily: 'var(--font-ui)',
        fontWeight: 600,
        fontSize: `${height}px`,
        lineHeight: 1,
        letterSpacing: '0.04em',
        color: 'currentColor',
        userSelect: 'none',
        ...style,
      }}
    >
      {title}
    </span>
  );
}

/** 摘录：带顶线的索引卡，保留旧导出名。 */
export function QuoteIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="3.5" y="5.5" width="17" height="13" rx="1" /><path d="M3.5 9h17M7 12.5h10M7 15.5h7" /></Glyph>;
}

/** 连线：横—竖—横折线，两端实心墨点。 */
export function ThreadIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M5 17h5a2 2 0 0 0 2-2V9a2 2 0 0 1 2-2h5" /><circle cx="5" cy="17" r="2" fill="currentColor" stroke="none" /><circle cx="19" cy="7" r="2" fill="currentColor" stroke="none" /></Glyph>;
}

/** 来源：有页签的资料夹，内有打印稿。 */
export function SourceIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M3.5 20V4.5h6l2 2H20.5V20z" /><path d="M6.5 10h11v7h-11zM9 13h6" /></Glyph>;
}

/** 文稿：单张稿纸，粗文线、细武线和正文行。 */
export function DraftIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M5.5 3.5h13v17h-13z" /><path d="M5.5 7h13" strokeWidth="2.2" /><path d="M5.5 9h13" strokeWidth="1" /><path d="M9 12h6M9 15h6M9 18h4" strokeWidth="1.4" /></Glyph>;
}

/** 笔记：平整便笺和两行手写波线。 */
export function NoteIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M5 4.5h14v15H5z" /><path d="M8 10c1.5-.8 2.6.6 4 0s2.4-.9 4 0M8 14c1.2-.6 2.2.4 4 0" /></Glyph>;
}

/** 文字资料：资料夹中的文字页，不画篇幅轨。 */
export function ArticleIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M3.5 20V4.5h6l2 2H20.5V20z" /><path d="M6.5 10h11v7h-11zM9 12.5h6M9 15h4" /></Glyph>;
}

/** 出处印的两个实心字形，与批准样稿 i-play / i-para 同源。 */
export function ProvenancePlayIcon({ size = 9, title, ...rest }: FieldIconProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none" focusable="false" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title} data-provenance-icon="video" {...rest}><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" /></svg>;
}

export function ProvenanceParagraphIcon({ size = 10, title, ...rest }: FieldIconProps) {
  return <svg width={size * .75} height={size} viewBox="0 0 9 12" fill="currentColor" stroke="none" focusable="false" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title} data-provenance-icon="text" {...rest}><path d="M3.9 .6H8.6V11.4H7V2.1H5.9V11.4H4.3V7H3.9A3.2 3.2 0 0 1 3.9 .6Z" /></svg>;
}

function StationeryGlyph({ size = 20, title, style, children, ...rest }: FieldIconProps & { children: ReactNode }) {
  return <svg width={size} height={size * .8} viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1" focusable="false" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title} style={{ color: 'var(--fg-3)', ...style }} {...rest}>{children}</svg>;
}

/** 目录迷你文具：按样稿 g-* 几何和材质绘制，内部细线保留完整对比度。 */
export function FolderMiniIcon(props: FieldIconProps) {
  return <StationeryGlyph {...props}><path d="M2.5 14.5V2.5h5.2l1.3 1.6h8.5v10.4z" style={{ fill: 'var(--paper-jacket)' }} /><rect x="4.5" y="6" width="11" height="6.5" style={{ fill: 'var(--paper-plain)' }} /><path d="M6.5 8.3h7M6.5 10.3h5" /></StationeryGlyph>;
}

export function IndexCardMiniIcon(props: FieldIconProps) {
  return <StationeryGlyph {...props}><rect x="2.5" y="3.5" width="15" height="9" style={{ fill: 'var(--paper-plain)' }} /><path d="M2.5 5.9h15" strokeWidth="1.5" style={{ stroke: 'var(--zhu)' }} /><path d="M4.5 8.6h11M4.5 10.8h11" /></StationeryGlyph>;
}

export function ManuscriptMiniIcon(props: FieldIconProps) {
  return <StationeryGlyph {...props}><rect x="4.5" y=".5" width="11" height="15" style={{ fill: 'var(--paper-manuscript)' }} /><path d="M4.5 3.6h11M8 6.5h5.5M8 8.8h5.5M8 11.1h4" /></StationeryGlyph>;
}

export function NoteMiniIcon(props: FieldIconProps) {
  return <StationeryGlyph {...props}><rect x="4" y="2" width="12" height="12" style={{ fill: 'var(--paper-note)' }} /><path d="M6.3 8c1.1-.6 2.2.5 3.3 0s2-.5 3.1 0M6.3 10.8c1.1-.6 2.1.4 3.1 0" /></StationeryGlyph>;
}

export function LightTableMiniIcon(props: FieldIconProps) {
  return <StationeryGlyph {...props}><path d="M2.5 14.5V3.5h1.5V2h5v1.5h8.5v11z" style={{ fill: 'var(--paper-wall)' }} /><rect x="4.5" y="6" width="5" height="3.5" /><rect x="10.8" y="6" width="4.7" height="6.5" /></StationeryGlyph>;
}

/** 视频：画面 + 下方句子刻度轨。 */
export function VideoIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="3.5" y="4.5" width="17" height="11" rx="1.5" /><path d="m10.5 7.6 4 2.4-4 2.4z" fill="currentColor" /><path d="M3.5 19h3M8 19h2M11.5 19h5M18 19h2.5" /></Glyph>;
}

/** 图片：两张叠放的照片（按原比例，不加衬底）。 */
export function ImageIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="3.5" y="7.5" width="11" height="12" rx="1" /><path d="M8 4.5h12.5v11" /></Glyph>;
}

/** 推文：带两行字的对话框（不是 ×）。 */
export function XLogoIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z" /><path d="M8 9h8M8 12h5" /></Glyph>;
}

/** 分组：托盘，左上一段标签沿。 */
export function GroupIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="3.5" y="5.5" width="17" height="14" rx="2" /><path d="M3.5 9.5h6" /></Glyph>;
}

/** 分组版式“按比例成行”：三行，每行两块宽窄不一、行高相同（图片按原比例排成行）。 */
export function RowsLayoutIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="3.5" y="4" width="10" height="4" rx=".8" /><rect x="15.5" y="4" width="5" height="4" rx=".8" /><rect x="3.5" y="10" width="5" height="4" rx=".8" /><rect x="10.5" y="10" width="10" height="4" rx=".8" /><rect x="3.5" y="16" width="7.5" height="4" rx=".8" /><rect x="13" y="16" width="7.5" height="4" rx=".8" /></Glyph>;
}

/** 分组版式“网格”：四个等大的方格。 */
export function GridLayoutIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" /><rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" /></Glyph>;
}

/** 分组版式“瀑布”：两列，竖条高低错落。 */
export function MasonryLayoutIcon(props: FieldIconProps) {
  return <Glyph {...props}><rect x="4" y="4" width="7" height="10" rx="1" /><rect x="4" y="16" width="7" height="4" rx="1" /><rect x="13" y="4" width="7" height="5" rx="1" /><rect x="13" y="11" width="7" height="9" rx="1" /></Glyph>;
}

/** 我写的（文稿与笔记的合称）：一支铅笔。 */
export function PencilIcon(props: FieldIconProps) {
  return <Glyph {...props}><path d="M4 20l1.2-4.6L15.6 5a1.9 1.9 0 0 1 2.7 0l.7.7a1.9 1.9 0 0 1 0 2.7L8.6 18.8z" /><path d="M13.8 6.8l3.4 3.4" /></Glyph>;
}
