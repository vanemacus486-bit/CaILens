/**
 * # SlidersIcon — 双滑杆「设置」图标
 *
 * 与参考图一致的样式:两条水平滑杆,旋钮(圆环)左上右下错开。
 * lucide 的 settings-2 旋钮朝向相反,sliders-horizontal 是三条,因此单独画一个。
 */

interface SlidersIconProps {
  size?: number
  strokeWidth?: number
  className?: string
}

export function SlidersIcon({ size = 16, strokeWidth = 1.75, className }: SlidersIconProps) {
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
      className={className}
      aria-hidden="true"
    >
      {/* 上滑杆:旋钮偏右 */}
      <path d="M2 5.5h8.6" />
      <circle cx="14.1" cy="5.5" r="3.5" />
      <path d="M17.6 5.5H22" />
      {/* 下滑杆:旋钮偏左 */}
      <path d="M2 18.5h4.9" />
      <circle cx="10.4" cy="18.5" r="3.5" />
      <path d="M13.9 18.5H22" />
    </svg>
  )
}
