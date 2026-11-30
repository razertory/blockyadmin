import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SignupDevice } from "../lib/signup";

export function SignupIp({ ip, device }: { ip: string | null; device: SignupDevice | null }) {
	const tipId = useId();
	const anchorRef = useRef<HTMLSpanElement>(null);
	const tipRef = useRef<HTMLDivElement>(null);
	const pointerType = useRef("");
	const [open, setOpen] = useState(false);
	const [box, setBox] = useState<{ top: number; left: number } | null>(null);
	const rows = deviceRows(device);

	useLayoutEffect(() => {
		if (!open) return;
		const anchor = anchorRef.current;
		const tip = tipRef.current;
		if (!anchor || !tip) return;
		const rect = anchor.getBoundingClientRect();
		const tipRect = tip.getBoundingClientRect();
		const left = Math.min(Math.max(8, rect.left), window.innerWidth - tipRect.width - 8);
		let top = rect.bottom + 6;
		if (top + tipRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - tipRect.height - 6);
		setBox({ top, left });
	}, [open, device]);

	useEffect(() => {
		if (!open) return;
		function close() {
			setOpen(false);
		}
		function onKey(event: KeyboardEvent) {
			if (event.key === "Escape") close();
		}
		window.addEventListener("keydown", onKey);
		window.addEventListener("scroll", close, true);
		window.addEventListener("resize", close);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("scroll", close, true);
			window.removeEventListener("resize", close);
		};
	}, [open]);

	if (!ip && rows.length === 0) return <>—</>;

	const label = ip ?? "—";
	if (rows.length === 0) return <span className="font-mono text-xs">{label}</span>;

	return (
		<>
			<span
				ref={anchorRef}
				tabIndex={0}
				className="cursor-help font-mono text-xs underline decoration-dotted decoration-stone-400 underline-offset-2"
				aria-describedby={open ? tipId : undefined}
				onPointerDown={(event) => {
					pointerType.current = event.pointerType;
				}}
				onPointerEnter={(event) => {
					if (event.pointerType === "mouse") setOpen(true);
				}}
				onPointerLeave={(event) => {
					if (event.pointerType === "mouse") setOpen(false);
				}}
				onFocus={() => {
					if (pointerType.current !== "touch") setOpen(true);
				}}
				onBlur={() => setOpen(false)}
				onClick={() => {
					if (pointerType.current !== "mouse") setOpen((value) => !value);
				}}
			>
				{label}
			</span>
			{open
				? createPortal(
						<div
							ref={tipRef}
							id={tipId}
							role="tooltip"
							style={{ top: box?.top ?? 0, left: box?.left ?? 0 }}
							className={`fixed z-50 w-80 max-w-[calc(100vw-1rem)] rounded-md border border-line bg-card p-2.5 text-left text-xs leading-5 text-stone-700 shadow-lg ${box ? "" : "invisible"}`}
						>
							{device?.summary ? <p className="mb-1.5 font-medium text-ink">{device.summary}</p> : null}
							<dl className="space-y-1.5">
								{rows.map((row) => (
									<div key={row.label}>
										<dt className="text-stone-500">{row.label}</dt>
										<dd className={row.mono ? "break-all font-mono" : "break-words"}>{row.value}</dd>
									</div>
								))}
							</dl>
						</div>,
						document.body,
					)
				: null}
		</>
	);
}

function deviceRows(device: SignupDevice | null): { label: string; value: string; mono: boolean }[] {
	if (!device) return [];
	const rows = [
		device.userAgent ? { label: "浏览器", value: device.userAgent, mono: false } : null,
		device.language ? { label: "语言", value: device.language, mono: false } : null,
		device.fingerprint ? { label: "指纹", value: device.fingerprint, mono: true } : null,
		device.raw ? { label: "设备", value: device.raw, mono: false } : null,
	];
	return rows.filter((row): row is { label: string; value: string; mono: boolean } => row !== null);
}
