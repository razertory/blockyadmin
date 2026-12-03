import { Link, redirect } from "react-router";
import type { Route } from "./+types/models";
import { OpenDashboard } from "../components/open-dashboard";
import { PayTags } from "../components/pay-tags";
import { Pager } from "../components/pager";
import { Shell, Time } from "../components/shell";
import { ForgeError, latestModels, type LatestModel } from "../lib/blockyforge.server";
import { noStoreHeaders, UUID } from "../lib/http";
import { PAGE_SIZE, requestedPage } from "../lib/pager";
import { requireAdmin } from "../lib/session.server";

export function meta() {
	return [{ title: "模型 · BlockyForge 管理" }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
	return noStoreHeaders();
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const env = context.cloudflare.env;
	await requireAdmin(request, env.ADMIN_KEY);
	const page = requestedPage(new URL(request.url).searchParams);
	const offset = (page - 1) * PAGE_SIZE;
	try {
		const result = await latestModels(env, offset);
		const origin = new URL(env.BLOCKYFORGE_URL).origin;
		const lastPage = result.total > 0 ? Math.ceil(result.total / PAGE_SIZE) : 1;
		if (page > lastPage) throw redirect(modelHref(lastPage));
		return { ...result, page, origin, error: null };
	} catch (error) {
		if (error instanceof ForgeError) return { models: [] as LatestModel[], total: 0, page, origin: "", error: error.message };
		throw error;
	}
}

export default function Models({ loaderData }: Route.ComponentProps) {
	const { models, total, page, origin, error } = loaderData;
	return (
		<Shell>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h1 className="text-xl font-semibold">模型</h1>
				<p className="text-sm text-stone-500">每个素材展示最新模型 · 共 {total} 个</p>
			</div>
			<p className="mt-2 text-sm text-stone-500">先授权登录，再打开素材详情。</p>
			{error ? <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-bad">{error}</p> : null}
			<div className="mt-4 hidden overflow-x-auto rounded-xl border border-line bg-card md:block">
				<table className="w-full min-w-[800px] text-left text-sm">
					<thead className="border-b border-line text-xs text-stone-500"><tr>
						<th className="px-3 py-2 font-medium">预览图</th><th className="px-3 py-2 font-medium">素材</th><th className="px-3 py-2 font-medium">用户信息</th><th className="px-3 py-2 font-medium">gamingId</th><th className="px-3 py-2 font-medium">模型创建时间</th><th className="px-3 py-2 font-medium">最新导出</th><th className="px-3 py-2 font-medium">操作</th>
					</tr></thead>
					<tbody>
						{models.length === 0 ? <tr><td colSpan={7} className="px-3 py-8 text-center text-stone-500">{error ? "没有可显示的模型" : "没有模型"}</td></tr> : models.map((model) => <tr key={model.assetId} className="border-t border-line align-top">
							<td className="px-3 py-3">{model.hasThumbnail && UUID.test(model.assetId) ? <img src={`/thumbnails/${model.assetId}`} alt={`${model.assetName} 预览`} className="h-16 w-16 rounded-md bg-stone-200 object-cover" /> : <div className="h-16 w-16 rounded-md bg-stone-200" aria-label="暂无预览图" />}</td>
							<td className="px-3 py-3"><div>{model.assetName}</div><div className="mt-1 font-mono text-xs text-stone-400">{model.assetId}</div></td>
							<td className="px-3 py-3"><ModelUser model={model} /></td>
							<td className="px-3 py-3 font-mono text-xs">{model.gamingId}</td>
							<td className="whitespace-nowrap px-3 py-3"><Time value={model.createdAt} /></td>
							<td className="whitespace-nowrap px-3 py-3"><LatestExport model={model} /></td>
							<td className="space-y-2 px-3 py-3"><OpenDashboard email={model.email} compact />{UUID.test(model.assetId) ? <a href={`${origin}/dashboard/assets/${model.assetId}`} className="block whitespace-nowrap text-right text-accent hover:underline">打开素材详情</a> : null}</td>
						</tr>)}
					</tbody>
				</table>
			</div>
			<ul className="mt-4 space-y-3 md:hidden">
				{models.length === 0 ? <li className="rounded-xl border border-line bg-card px-3 py-8 text-center text-sm text-stone-500">{error ? "没有可显示的模型" : "没有模型"}</li> : models.map((model) => (
					<li key={model.assetId} className="flex gap-3 rounded-xl border border-line bg-card p-3 text-sm">
						{model.hasThumbnail && UUID.test(model.assetId) ? <img src={`/thumbnails/${model.assetId}`} alt={`${model.assetName} 预览`} className="h-16 w-16 shrink-0 rounded-md bg-stone-200 object-cover" /> : <div className="h-16 w-16 shrink-0 rounded-md bg-stone-200" aria-label="暂无预览图" />}
						<div className="min-w-0 flex-1">
							<div className="truncate font-medium">{model.assetName}</div>
							<ModelUser model={model} />
							<div className="mt-1 break-all font-mono text-xs text-stone-500">{model.gamingId}</div>
							<div className="mt-1 text-xs text-stone-500"><Time value={model.createdAt} /></div>
							<div className="mt-1 text-xs text-stone-500">最新导出：<LatestExport model={model} /></div>
							<div className="mt-2 space-y-2"><OpenDashboard email={model.email} compact />{UUID.test(model.assetId) ? <a href={`${origin}/dashboard/assets/${model.assetId}`} className="block text-right text-xs text-accent hover:underline">打开素材详情</a> : null}</div>
						</div>
					</li>
				))}
			</ul>
			<Pager page={page} total={total} hasMore={false} href={modelHref} />
		</Shell>
	);
}

function ModelUser({ model }: { model: LatestModel }) {
	return (
		<div className="min-w-0">
			<div className="flex flex-wrap items-center gap-2">
				<Link to={`/users/${model.userId}`} className="font-medium hover:underline" prefetch="none">{model.name || "未命名"}</Link>
				<PayTags subscribed={model.subscribed} credits={model.purchasedCredits} />
			</div>
			<div className="break-all text-stone-600">{model.email}</div>
			<div className="mt-1 text-xs text-stone-500">地区：{model.country ?? "—"}</div>
		</div>
	);
}

function LatestExport({ model }: { model: LatestModel }) {
	if (!model.latestExport) return <span>暂无导出</span>;
	return <span>{model.latestExport.format} · <Time value={model.latestExport.createdAt} /></span>;
}

function modelHref(page: number) {
	return page > 1 ? `/models?page=${page}` : "/models";
}
