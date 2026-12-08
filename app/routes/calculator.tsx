import { useMemo, useState } from "react";
import { Shell } from "../components/shell";

const RATE = 7; // RMB -> USD
const MODEL = "gpt-6.2-sol";
/** 官方参考价（RMB / 1M tokens，标准档 ≤272K） */
const OFFICIAL_RMB = { input: 14, output: 70, cacheRead: 0.7, cacheCreate: 17.5 };
/** 混合权重：估算一般用量的输入/输出/缓存读取占比 */
const MIX = { input: 0.4, output: 0.1, cacheRead: 0.5 };

/** 中转站价格预设 */
const PRESETS: Array<{ name: string; label: string; prices: { input: number; output: number; cacheRead: number } }> = [
	{ name: "ccapi", label: "ccapi · GPT不降智6专用（0.16x）", prices: { input: 0.32, output: 1.6, cacheRead: 0.02 } },
	{ name: "ccapi-pro", label: "ccapi · GPT Pro（0.1x）", prices: { input: 0.2, output: 1, cacheRead: 0.01 } },
	{ name: "apikeyfan", label: "apikeyfan · gpt-6.2-sol", prices: { input: 1, output: 5, cacheRead: 0.05 } },
	{ name: "gpt-ultrafast", label: "GPT ultrafast（0.4x）", prices: { input: 0.8, output: 4, cacheRead: 0.04 } },
];

const fmt = (n: number, digits = 2) =>
	n.toLocaleString("zh-CN", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

export function meta() {
	return [{ title: "费率计算器 · BlockyForge 管理" }, { name: "robots", content: "noindex, nofollow" }];
}

export default function Calculator() {
	const [preset, setPreset] = useState<string>("ccapi");
	// 中转站价格（RMB / 1M tokens）
	const [prices, setPrices] = useState(PRESETS[0].prices);
	const [budgetRmbText, setBudgetRmbText] = useState("10");
	const budgetRmb = Number(budgetRmbText);

	const result = useMemo(() => {
		if (budgetRmb <= 0) return null;
		const tokens = {
			input: (budgetRmb * MIX.input / prices.input) * 1e6,
			output: (budgetRmb * MIX.output / prices.output) * 1e6,
			cacheRead: (budgetRmb * MIX.cacheRead / prices.cacheRead) * 1e6,
		};
		const total = tokens.input + tokens.output + tokens.cacheRead;
		if (total <= 0) return null;
		const perMillionRmb = budgetRmb / (total / 1e6); // 混合单价 RMB / 1M
		const valueRmb =
			(tokens.input / 1e6) * OFFICIAL_RMB.input +
			(tokens.output / 1e6) * OFFICIAL_RMB.output +
			(tokens.cacheRead / 1e6) * OFFICIAL_RMB.cacheRead;
		return { tokens, total, perMillionRmb, perMillionUsd: perMillionRmb / RATE, valueUsd: valueRmb / RATE, valueRmb, valueUsdLong: (valueRmb * 1.3) / RATE };
	}, [prices, budgetRmb]);

	const priceFields: Array<[keyof typeof prices, string]> = [
		["input", "输入价格（¥ / 1M tokens）"],
		["output", "输出价格（¥ / 1M tokens）"],
		["cacheRead", "缓存读取价格（¥ / 1M tokens）"],
	];

	return (
		<Shell>
			<h1 className="text-xl font-semibold">中转站费率计算器</h1>
			<p className="mt-1 text-sm text-stone-500">模型：{MODEL} · 汇率 ¥{RATE} = $1 · 价格单位为人民币 / 1M tokens</p>

			<div className="mt-6 grid gap-6 lg:grid-cols-2">
				<section className="space-y-5 rounded-xl border border-line bg-card p-4">
					<h2 className="text-sm font-semibold text-stone-600">中转站价格（RMB / 1M）</h2>
					<label className="block text-sm">
						<span className="text-stone-500">中转站预设</span>
						<select
							value={preset}
							onChange={(e) => {
								const name = e.target.value;
								setPreset(name);
								const found = PRESETS.find((p) => p.name === name);
								if (found) setPrices(found.prices);
							}}
							className="mt-1 w-full rounded-md border border-line bg-white px-3 py-2 text-sm outline-none focus:border-stone-400"
						>
							{PRESETS.map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
							<option value="custom">自定义…</option>
						</select>
					</label>
					{priceFields.map(([key, label]) => (
						<label key={key} className="block text-sm">
							<span className="text-stone-500">{label}</span>
							<input
								type="number"
								min={0}
								step="0.01"
								value={prices[key]}
								onChange={(e) => {
									setPrices((p) => ({ ...p, [key]: Number(e.target.value) }));
									setPreset("custom");
								}}
								className="mt-1 w-full rounded-md border border-line bg-white px-3 py-2 font-mono text-sm outline-none focus:border-stone-400"
							/>
						</label>
					))}

					<label className="block text-sm">
						<span className="text-stone-500">充值 / RMB token 预算（¥）</span>
						<input
							type="text"
							inputMode="decimal"
							value={budgetRmbText}
							onChange={(e) => setBudgetRmbText(e.target.value)}
							className="mt-1 w-full rounded-md border border-line bg-white px-3 py-2 font-mono text-sm outline-none focus:border-stone-400"
						/>
					</label>

					<p className="text-xs text-stone-400">
						混合权重（一般用量估算）：输入 {MIX.input * 100}% · 输出 {MIX.output * 100}% · 缓存读取 {MIX.cacheRead * 100}%。
						官方参考（RMB / 1M，标准档 ≤272K）：输入 ¥{OFFICIAL_RMB.input} · 输出 ¥{OFFICIAL_RMB.output} · 缓存读取 ¥{OFFICIAL_RMB.cacheRead} · 缓存创建 ¥{OFFICIAL_RMB.cacheCreate}
					</p>
				</section>

				<section className="rounded-xl border border-line bg-card p-4">
					<h2 className="text-sm font-semibold text-stone-600">¥{fmt(budgetRmb)} 实际能获得的 token</h2>
					{result ? (
						<dl className="mt-3 space-y-2 text-sm">
							<div className="flex justify-between"><dt className="text-stone-500">输入 tokens（按 {MIX.input * 100}% 预算）</dt><dd className="font-mono">{fmt(Math.round(result.tokens.input))}</dd></div>
							<div className="flex justify-between"><dt className="text-stone-500">输出 tokens（按 {MIX.output * 100}% 预算）</dt><dd className="font-mono">{fmt(Math.round(result.tokens.output))}</dd></div>
							<div className="flex justify-between"><dt className="text-stone-500">缓存读取 tokens（按 {MIX.cacheRead * 100}% 预算）</dt><dd className="font-mono">{fmt(Math.round(result.tokens.cacheRead))}</dd></div>
							<div className="flex justify-between border-t border-line pt-2"><dt className="text-stone-500">合计 tokens</dt><dd className="font-mono font-semibold">{fmt(Math.round(result.total))}</dd></div>
							<div className="flex justify-between border-t border-line pt-2"><dt className="text-stone-500">混合单价</dt><dd className="font-mono">¥{fmt(result.perMillionRmb, 4)} ≈ ${fmt(result.perMillionUsd, 4)} / 1M</dd></div>
							<div className="flex justify-between"><dt className="text-stone-500">实际美元 token 开销</dt><dd className="font-mono text-base font-semibold text-accent">${fmt(result.valueUsd, 4)}</dd></div>
							<div className="flex justify-between"><dt className="text-stone-500">实际美元 token 开销 (+30% &gt; 275k)</dt><dd className="font-mono">${fmt(result.valueUsdLong, 4)}</dd></div>
							<div className="flex justify-between"><dt className="text-stone-500">实际充值 (+30% &gt; 275k)</dt><dd className="font-mono">¥{fmt(budgetRmb * 1.3)}</dd></div>
							<p className="pt-1 text-xs text-stone-400">按官方 RMB 价格（输入 ¥{OFFICIAL_RMB.input} · 输出 ¥{OFFICIAL_RMB.output} · 缓存读取 ¥{OFFICIAL_RMB.cacheRead}）折算这些 token 的价值，再按 ¥{RATE} = $1 换算成美元。</p>
						</dl>
					) : (
						<p className="mt-3 text-sm text-stone-500">请填写有效的预算和价格。</p>
					)}
				</section>
			</div>
		</Shell>
	);
}
