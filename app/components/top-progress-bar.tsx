import { useEffect, useRef, useState } from "react";
import { useNavigation } from "react-router";

/**
 * 顶部页面加载进度条（基于 React Router 导航状态）。
 * 空闲时隐藏，导航期间做假进度推进，完成后短暂填满再淡出。
 */
export function TopProgressBar() {
	const navigation = useNavigation();
	const loading = navigation.state !== "idle";

	const [progress, setProgress] = useState(0);
	const [visible, setVisible] = useState(false);
	const timer = useRef<ReturnType<typeof setInterval> | null>(null);
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (loading) {
			if (hideTimer.current) {
				clearTimeout(hideTimer.current);
				hideTimer.current = null;
			}
			setVisible(true);
			setProgress((p) => (p === 0 ? 8 : Math.max(p, 8)));
			timer.current = setInterval(() => {
				setProgress((p) => p + (100 - p) * 0.08); // 越接近 100 越慢
			}, 120);
		} else if (visible) {
			if (timer.current) {
				clearInterval(timer.current);
				timer.current = null;
			}
			setProgress(100);
			hideTimer.current = setTimeout(() => {
				setVisible(false);
				setProgress(0);
			}, 250);
		}
		return () => {
			if (timer.current) {
				clearInterval(timer.current);
				timer.current = null;
			}
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [loading]);

	if (!visible) return null;

	return (
		<div
			className="fixed inset-x-0 top-0 z-[9999] h-0.5 bg-transparent"
			role="progressbar"
			aria-valuenow={Math.round(progress)}
			aria-valuemin={0}
			aria-valuemax={100}
		>
			<div
				className="h-full bg-accent transition-[width] duration-150 ease-out"
				style={{ width: `${Math.min(progress, 100)}%`, opacity: progress >= 100 ? 0.4 : 1 }}
			/>
		</div>
	);
}
