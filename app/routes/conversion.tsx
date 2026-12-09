import { useState } from "react";
import type { Route } from "./+types/conversion";
import { Shell } from "../components/shell";
import { conversionFunnel, ForgeError, type ConversionDay } from "../lib/blockyforge.server";
import { noStoreHeaders } from "../lib/http";
import { requireAdmin } from "../lib/session.server";
import { formatInt, formatPercent } from "../lib/tokens";

export function meta() {
	return [{ title: "转化率分析 · BlockyForge 管理" }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
	return noStoreHeaders();
}

// DOM lib 的 CacheStorage 类型缺 default，运行时（workers）存在。
const workerCaches = caches as unknown as { default: Cache };

export async function loader({ request, context }: Route.LoaderArgs) {
	const env = context.cloudflare.env;
	await requireAdmin(request, env.ADMIN_KEY);
	try {
		const days = await conversionFunnel(env, 14, workerCaches.default);
		return { days, error: null };
	} catch (error) {
		if (error instanceof ForgeError) {
			return { days: [] as ConversionDay[], error: error.message };
		}
		throw error;
	}
}

type MetricKey = "uv" | "register" | "generate" | "export" | "pay";

const METRICS: { key: MetricKey; label: string; tone: string; base: MetricKey | null }[] = [
	{ key: "uv", label: "UV", tone: "bg-stone-400", base: null },
	{ key: "register", label: "注册", tone: "bg-accent", base: "uv" },
	{ key: "generate", label: "生成", tone: "bg-sky-500", base: "register" },
	{ key: "export", label: "导出", tone: "bg-amber-500", base: "register" },
	{ key: "pay", label: "支付", tone: "bg-rose-500", base: "register" },
];

function percent(day: ConversionDay, key: MetricKey): string {
	const metric = METRICS.find((metric) => metric.key === key)!;
	if (!metric.base) return "";
	const base = day[metric.base];
	return formatPercent(base > 0 ? day[key] / base : 0);
}

export default function Conversion({ loaderData }: Route.ComponentProps) {
	const { days, error } = loaderData;
	const totals = METRICS.map((metric) => ({
		...metric,
		value: days.reduce((sum, day) => sum + day[metric.key], 0),
	}));
	const totalUv = totals[0].value;
	const totalRegister = totals[1].value;
	function totalPercent(metric: (typeof totals)[number]): string {
		if (!metric.base) return "";
		const base = metric.base === "uv" ? totalUv : totalRegister;
		return formatPercent(base > 0 ? metric.value / base : 0);
	}
	return (
		<Shell>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h1 className="text-xl font-semibold">转化率分析</h1>
				<p className="text-sm text-stone-500">最近 14 天 UV / 注册 / 生成 / 导出 / 支付 · 按北京时间分日 · 今天为不完整日</p>
			</div>

			{error ? <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-bad">{error}</p> : null}
			{!error ? (
				days.length === 0 ? (
					<p className="mt-6 rounded-xl border border-line bg-card px-3 py-8 text-center text-sm text-stone-500">最近 14 天没有数据。</p>
				) : (
					<>
						<section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
							{totals.map((metric) => (
								<div key={metric.key} className="rounded-xl border border-line bg-card px-4 py-3">
									<p className="flex items-center gap-1.5 text-xs text-stone-500">
										<span className={`inline-block h-2.5 w-2.5 rounded-sm ${metric.tone}`} />
										{metric.key === "uv" ? "访客 UV" : `${metric.label}用户`}
									</p>
									<p className="mt-1 text-2xl font-semibold tabular-nums">
										{formatInt(metric.value)}
										{metric.base ? <span className="ml-2 text-sm font-normal text-stone-500">{totalPercent(metric)}</span> : null}
									</p>
									<p className="mt-0.5 text-xs text-stone-400">
										{metric.base ? `占${METRICS.find((item) => item.key === metric.base)!.label} ${totalPercent(metric)}` : "漏斗入口"}
									</p>
								</div>
							))}
						</section>
						<Chart days={days} />
						<DayTable days={days} />
						<p className="mt-3 text-xs text-stone-500">
							每日数字为当天发生对应行为的去重用户数（UV 为 Umami 独立访客）；百分比以当日 UV（注册）或注册（生成/导出/支付）为基准换算。结果缓存 5 分钟以降低查询开销。
						</p>
					</>
				)
			) : null}
		</Shell>
	);
}

const BAR_HEIGHT_PX = 224;
const TICKS = [1, 0.75, 0.5, 0.25, 0];

function Chart({ days }: { days: ConversionDay[] }) {
	const max = Math.max(1, ...days.flatMap((day) => [day.uv, day.register, day.generate, day.export, day.pay]));
	const today = days[days.length - 1]?.date;
	const [hover, setHover] = useState<{ day: ConversionDay; metric: MetricKey } | null>(null);
	const hoverMetric = hover ? METRICS.find((metric) => metric.key === hover.metric)! : null;
	return (
		<section className="mt-4 rounded-xl border border-line bg-card p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-sm font-medium">每日转化漏斗</h2>
				<div className="flex items-center gap-4 text-xs text-stone-600">
					{METRICS.map((metric) => (
						<span key={metric.key} className="flex items-center gap-1.5">
							<span className={`inline-block h-2.5 w-2.5 rounded-sm ${metric.tone}`} />
							{metric.label}
						</span>
					))}
				</div>
			</div>
			<div className="relative mt-4 flex gap-2">
				<div className="relative shrink-0 text-right text-[10px] leading-none text-stone-400 tabular-nums" style={{ height: `${BAR_HEIGHT_PX}px`, width: "3.25rem" }}>
					{TICKS.map((tick) => (
						<span key={tick} className="absolute right-0" style={{ top: `${(1 - tick) * 100}%`, transform: "translateY(-50%)" }}>
							{formatInt(Math.round(max * tick))}
						</span>
					))}
				</div>
				<div className="relative min-w-0 flex-1" style={{ height: `${BAR_HEIGHT_PX}px` }} onMouseLeave={() => setHover(null)}>
					{TICKS.map((tick) => (
						<div key={tick} className="absolute inset-x-0 border-t border-line" style={{ top: `${(1 - tick) * 100}%` }} />
					))}
					<div className="absolute inset-0 flex items-end">
						{days.map((day) => (
							<div key={day.date} className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5">
								{METRICS.map((metric) => (
									<Bar
										key={metric.key}
										value={day[metric.key]}
										max={max}
										tone={metric.tone}
										onHover={() => setHover({ day, metric: metric.key })}
									/>
								))}
							</div>
						))}
					</div>
					{hover && hoverMetric ? (
						<div
							className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-md border border-line bg-card px-2.5 py-1.5 text-xs shadow-md"
							style={{
								left: `${(days.indexOf(hover.day) + 0.5) * (100 / days.length)}%`,
								bottom: `calc(${(Math.min(hover.day[hover.metric], max) / max) * 100}% + 8px)`,
							}}
						>
							<p className="whitespace-nowrap text-stone-500">{hover.day.date} · {hoverMetric.label}</p>
							<p className="whitespace-nowrap font-medium tabular-nums">
								{formatInt(hover.day[hover.metric])} {hover.metric === "uv" ? "人次" : "人"}
								{hover.metric !== "uv" ? <span className="ml-1 font-normal text-stone-500">{percent(hover.day, hover.metric)}</span> : null}
							</p>
						</div>
					) : null}
				</div>
			</div>
			<div className="mt-2 flex gap-2">
				<div className="shrink-0" style={{ width: "3.25rem" }} />
				<div className="flex min-w-0 flex-1">
					{days.map((day) => (
						<div key={day.date} className="min-w-0 flex-1 text-center text-xs text-stone-600">
							{day.date.slice(5)}
							<span className="block text-[10px] text-stone-400">{day.date === today ? "今天" : day.weekday}</span>
						</div>
					))}
				</div>
			</div>
		</section>
	);
}

function Bar({ value, max, tone, onHover }: { value: number; max: number; tone: string; onHover: () => void }) {
	const pct = value > 0 ? Math.max(1.5, (value / max) * 100) : 0;
	return (
		<div className="h-full w-2.5 sm:w-4" onMouseEnter={onHover}>
			{pct > 0 ? <div className={`w-full rounded-t-sm ${tone}`} style={{ height: `${pct}%` }} /> : null}
		</div>
	);
}

function DayTable({ days }: { days: ConversionDay[] }) {
	const totalUvFoot = days.reduce((sum, day) => sum + day.uv, 0);
	const totalRegisterFoot = days.reduce((sum, day) => sum + day.register, 0);
	function footPercent(metric: (typeof METRICS)[number], total: number): string {
		if (!metric.base) return "";
		const base = metric.base === "uv" ? totalUvFoot : totalRegisterFoot;
		return formatPercent(base > 0 ? total / base : 0);
	}
	return (
		<div className="mt-4 overflow-x-auto rounded-xl border border-line bg-card">
			<table className="w-full min-w-[640px] text-left text-sm">
				<thead className="border-b border-line text-xs text-stone-500">
					<tr>
						<th className="px-3 py-2 font-medium">日期</th>
						{METRICS.map((metric) => (
							<th key={metric.key} className="px-3 py-2 font-medium">
								{metric.label}{metric.key !== "uv" ? <span className="text-stone-400"> / {metric.base === "uv" ? "UV" : "注册"}</span> : null}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{days.map((day) => (
						<tr key={day.date} className="border-t border-line">
							<td className="px-3 py-2 whitespace-nowrap">{day.date} {day.weekday}</td>
							{METRICS.map((metric) => (
								<td key={metric.key} className="px-3 py-2 tabular-nums">
									{formatInt(day[metric.key])}
									{metric.base ? <span className="ml-1.5 text-xs text-stone-400">{percent(day, metric.key)}</span> : null}
								</td>
							))}
						</tr>
					))}
				</tbody>
				<tfoot className="border-t border-line font-medium">
					<tr>
						<td className="px-3 py-2">合计</td>
						{METRICS.map((metric) => {
							const total = days.reduce((sum, day) => sum + day[metric.key], 0);
							return (
								<td key={metric.key} className="px-3 py-2 tabular-nums">
									{formatInt(total)}
									{metric.base ? <span className="ml-1.5 text-xs font-normal text-stone-400">{footPercent(metric, total)}</span> : null}
								</td>
							);
						})}
					</tr>
				</tfoot>
			</table>
		</div>
	);
}
