import { Link } from "react-router";
import { PAGE_SIZE, pageWindow } from "../lib/pager";

export function Pager({ page, total, hasMore, href }: { page: number; total: number | null; hasMore: boolean; href: (page: number) => string }) {
	const fromTotal = total == null ? null : Math.max(1, Math.ceil(total / PAGE_SIZE));
	const pages = fromTotal == null ? (hasMore ? page + 1 : page) : Math.max(fromTotal, hasMore ? page + 1 : page);
	if (pages <= 1) return null;
	const current = Math.min(Math.max(page, 1), pages);
	return (
		<nav className="mt-4 flex flex-wrap items-center justify-center gap-1 text-sm" aria-label="分页">
			<Step href={current > 1 ? href(current - 1) : null}>上一页</Step>
			{pageWindow(current, pages).map((item, index) =>
				item === "gap" ? (
					<span key={`gap-${index}`} className="px-1 text-stone-400" aria-hidden="true">…</span>
				) : (
					<Step key={item} href={item === current ? null : href(item)} current={item === current}>
						{item}
					</Step>
				),
			)}
			<Step href={current < pages ? href(current + 1) : null}>下一页</Step>
		</nav>
	);
}

function Step({ href, current = false, children }: { href: string | null; current?: boolean; children: React.ReactNode }) {
	const className = current
		? "inline-flex min-w-8 items-center justify-center rounded-md bg-ink px-2 py-1.5 font-medium tabular-nums text-white"
		: "inline-flex min-w-8 items-center justify-center rounded-md border border-line bg-card px-2 py-1.5 tabular-nums";
	if (current) return <span aria-current="page" className={className}>{children}</span>;
	if (!href) return <span className="inline-flex min-w-8 items-center justify-center px-2 py-1.5 text-stone-300">{children}</span>;
	return <Link to={href} prefetch="none" className={className}>{children}</Link>;
}
