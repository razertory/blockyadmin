import { countryName } from "./country";
import { umamiDailyUniques } from "./umami.server";
import { nullableNumber, nullableText, text } from "./format";
import { parseSignupDevice, type SignupDevice } from "./signup";

export class ForgeError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "ForgeError";
	}
}

export type AdminUser = {
	id: string;
	name: string;
	email: string;
	createdAt: string;
	stripeCustomerId: string | null;
	subscriptionStatus: string | null;
	assetCount: number;
	currentCredits: number;
	creditLimit: number;
	plan: string;
	planSource: "manual" | "stripe" | null;
};

export type UserProfile = {
	id: string;
	name: string;
	email: string;
	avatarUrl: string | null;
	stripeCustomerId: string | null;
	createdAt: string;
	updatedAt: string;
	emailVerifiedAt: string | null;
	googleLinked: boolean;
	country: string | null;
};

export type AssetRow = {
	id: string;
	name: string;
	status: string;
	prompt: string;
	cubeCount: number | null;
	boneCount: number | null;
	errorMessage: string | null;
	createdAt: string;
	updatedAt: string;
	hasThumbnail: boolean;
};

type QueryResult = { data: Record<string, unknown>[]; count: number };

const TABLES = new Set([
	"users",
	"assets",
	"subscriptions",
	"plan_grants",
	"credit_grants",
	"models",
	"kvs",
	"model_previews",
	"game_configs",
	"tasks",
]);

export type TokenUsageDay = {
	date: string;
	weekday: string;
	tasks: number;
	withUsage: number;
	inputTokens: number;
	outputTokens: number;
};

export type TokenUsage = {
	days: TokenUsageDay[];
	totalTasks: number;
	totalInput: number;
	totalOutput: number;
};

const TZ = "Asia/Shanghai";
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const weekdayFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: TZ, weekday: "short" });

// 最近 N 天（含今天）的每日 token 用量，按北京时间分日；传 userId 时只统计该用户。
export async function dailyTokenUsage(env: Env, opts: { days?: number; userId?: string } = {}): Promise<TokenUsage> {
	const clamped = Math.min(Math.max(opts.days ?? 7, 1), 30);
	const userId = opts.userId;
	const startMs = utcMidnightMs(dayKeyFormatter.format(new Date())) - (clamped - 1) * DAY_MS - TZ_OFFSET_MS;
	const buckets = new Map<string, TokenUsageDay>();
	for (let i = 0; i < clamped; i++) {
		const date = dayKeyFormatter.format(new Date(startMs + i * DAY_MS));
		buckets.set(date, { date, weekday: weekdayLabel(date), tasks: 0, withUsage: 0, inputTokens: 0, outputTokens: 0 });
	}
	await eachPage(env, "tasks", {
		select: "created_at,prompt_tokens,completion_tokens",
		created_at: `gte.${new Date(startMs).toISOString()}`,
		...(userId ? { user_id: `eq.${userId}` } : {}),
		order: "created_at.asc",
	}, (row) => {
		if (typeof row.created_at !== "string") return;
		const bucket = buckets.get(dayKeyFormatter.format(new Date(row.created_at)));
		if (!bucket) return;
		bucket.tasks += 1;
		if (row.prompt_tokens == null && row.completion_tokens == null) return;
		bucket.withUsage += 1;
		bucket.inputTokens += nullableNumber(row.prompt_tokens) ?? 0;
		bucket.outputTokens += nullableNumber(row.completion_tokens) ?? 0;
	});
	const ordered = [...buckets.values()];
	return {
		days: ordered,
		totalTasks: ordered.reduce((sum, day) => sum + day.tasks, 0),
		totalInput: ordered.reduce((sum, day) => sum + day.inputTokens, 0),
		totalOutput: ordered.reduce((sum, day) => sum + day.outputTokens, 0),
	};
}

function utcMidnightMs(localDate: string): number {
	const [y, m, d] = localDate.split("-").map(Number);
	if (!y || !m || !d) throw new ForgeError(500, "日期解析失败。");
	return Date.UTC(y, m - 1, d);
}

function weekdayLabel(date: string): string {
	const parsed = new Date(`${date}T00:00:00+08:00`);
	return Number.isNaN(parsed.getTime()) ? "" : weekdayFormatter.format(parsed);
}

export type ConversionDay = {
	date: string;
	weekday: string;
	uv: number;
	register: number;
	generate: number;
	export: number;
	pay: number;
};

// 最近 N 天（含今天）的转化漏斗：每日注册/生成/导出/支付的去重用户数，按北京时间分日。
// 支持传入 caches.default（Workers Cache API）缓存结果，避免重复查询。
const CONVERSION_CACHE_TTL_S = 300;

export async function conversionFunnel(env: Env, days = 14, cache?: Cache): Promise<ConversionDay[]> {
	const clamped = Math.min(Math.max(days, 1), 60);
	if (cache) {
		const hit = await cache.match(`https://cache.internal/conversion-funnel?days=${clamped}`);
		if (hit) {
			const value: unknown = await hit.json();
			if (Array.isArray(value)) return value as ConversionDay[];
		}
	}

	const startMs = utcMidnightMs(dayKeyFormatter.format(new Date())) - (clamped - 1) * DAY_MS - TZ_OFFSET_MS;
	const startIso = new Date(startMs).toISOString();
	const buckets = new Map<string, ConversionDay>();
	for (let i = 0; i < clamped; i++) {
		const date = dayKeyFormatter.format(new Date(startMs + i * DAY_MS));
		buckets.set(date, { date, weekday: weekdayLabel(date), uv: 0, register: 0, generate: 0, export: 0, pay: 0 });
	}

	function bucketFor(iso: unknown): ConversionDay | undefined {
		if (typeof iso !== "string") return undefined;
		return buckets.get(dayKeyFormatter.format(new Date(iso)));
	}
	// 生成：当天创建过素材的去重用户；导出：先记 assetId，随后换成 userId；支付：购买型积分发放或订阅
	const generators = new Map<string, Set<string>>();
	const exportAssetIds = new Set<string>();
	const exportsByDay = new Map<string, Set<string>>();
	const payers = new Map<string, Set<string>>();

	const [registerQuery, generateQuery, exportQuery, payQuery, uvByDay] = await Promise.all([
		eachPage(env, "users", {
			select: "created_at",
			created_at: `gte.${startIso}`,
			order: "created_at.asc",
		}, (row) => {
			const bucket = bucketFor(row.created_at);
			if (bucket) bucket.register += 1;
		}),
		eachPage(env, "assets", {
			select: "user_id,created_at",
			created_at: `gte.${startIso}`,
			order: "created_at.asc",
		}, (row) => {
			const bucket = bucketFor(row.created_at);
			const userId = text(row.user_id);
			if (!bucket || !userId) return;
			let users = generators.get(bucket.date);
			if (!users) generators.set(bucket.date, (users = new Set()));
			users.add(userId);
		}),
		eachPage(env, "kvs", {
			select: "key,created_at",
			key: "like.model-export:*",
			created_at: `gte.${startIso}`,
			order: "created_at.asc",
		}, (row) => {
			const bucket = bucketFor(row.created_at);
			const assetId = exportAssetIdFromKey(text(row.key));
			if (!bucket || !assetId) return;
			let users = exportsByDay.get(bucket.date);
			if (!users) exportsByDay.set(bucket.date, (users = new Set()));
			users.add(assetId); // 先记 assetId，随后换成 userId
			exportAssetIds.add(assetId);
		}),
		Promise.all([
			eachPage(env, "credit_grants", {
				select: "user_id,created_at",
				source: "eq.purchase",
				created_at: `gte.${startIso}`,
				order: "created_at.asc",
			}, (row) => markPayer(row.user_id, row.created_at, payers, buckets)),
			eachPage(env, "subscriptions", {
				select: "user_id,created_at",
				created_at: `gte.${startIso}`,
				order: "created_at.asc",
			}, (row) => markPayer(row.user_id, row.created_at, payers, buckets)),
		]),
		umamiDailyUniques(clamped).catch(() => new Map<string, number>()),
	]);
	for (const bucket of buckets.values()) {
		bucket.uv = uvByDay.get(bucket.date) ?? 0;
	}

	// 导出记录只有 assetId，补一次批量查询映射到 userId（14 天内的导出量有限，开销小）
	const assetOwners = new Map<string, string>();
	const ids = [...exportAssetIds];
	for (let i = 0; i < ids.length; i += 100) {
		const page = await queryTable(env, "assets", {
			select: "id,user_id",
			id: `in.${JSON.stringify(ids.slice(i, i + 100))}`,
			order: "id.asc",
			limit: 100,
		});
		for (const row of page.data) {
			const id = text(row.id);
			const userId = text(row.user_id);
			if (id && userId) assetOwners.set(id, userId);
		}
	}

	for (const [date, assetIds] of exportsByDay) {
		const users = new Set([...assetIds].map((assetId) => assetOwners.get(assetId)).filter((userId): userId is string => Boolean(userId)));
		const bucket = buckets.get(date);
		if (bucket) bucket.export = users.size;
	}
	for (const [date, users] of generators) {
		const bucket = buckets.get(date);
		if (bucket) bucket.generate = users.size;
	}
	for (const [date, users] of payers) {
		const bucket = buckets.get(date);
		if (bucket) bucket.pay = users.size;
	}

	const value = [...buckets.values()];
	if (cache) {
		await cache.put(
			`https://cache.internal/conversion-funnel?days=${clamped}`,
			new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${CONVERSION_CACHE_TTL_S}` } }),
		);
	}
	return value;
}

function markPayer(userIdValue: unknown, createdAtValue: unknown, payers: Map<string, Set<string>>, buckets: Map<string, ConversionDay>) {
	if (typeof createdAtValue !== "string") return;
	const date = dayKeyFormatter.format(new Date(createdAtValue));
	const userId = text(userIdValue);
	if (!buckets.has(date) || !userId) return;
	let users = payers.get(date);
	if (!users) payers.set(date, (users = new Set()));
	users.add(userId);
}

function exportAssetIdFromKey(key: string): string | null {
	const match = /^model-export:([^:]+):/.exec(key);
	return match?.[1] ?? null;
}

export type BillingFilter = "subscribed" | "checked_out" | "unsubscribed" | "checkout_unpaid" | "credits";

export type BillingSummary = {
	total: number;
	subscribed: number;
	creditPurchasers: number;
	checkoutUnpaid: number;
};

export async function creditPurchaserIds(env: Env): Promise<Set<string>> {
	const ids = new Set<string>();
	await eachPage(env, "credit_grants", { select: "user_id", source: "eq.purchase", order: "id.asc" }, (row) => {
		const id = text(row.user_id);
		if (id) ids.add(id);
	});
	return ids;
}

export async function userPurchasedCredits(env: Env, userId: string): Promise<boolean> {
	const result = await queryTable(env, "credit_grants", {
		select: "id",
		user_id: `eq.${userId}`,
		source: "eq.purchase",
		limit: 1,
	});
	return result.data.length > 0;
}

export function matchesBilling(user: AdminUser, filter: BillingFilter, purchasers: ReadonlySet<string>) {
	const purchased = purchasers.has(user.id);
	if (filter === "subscribed") return Boolean(user.subscriptionStatus);
	if (filter === "checked_out") return Boolean(user.stripeCustomerId);
	if (filter === "credits") return purchased;
	if (filter === "checkout_unpaid") return Boolean(user.stripeCustomerId) && !user.subscriptionStatus && !purchased;
	return !user.subscriptionStatus;
}

export async function billingSummary(env: Env, purchasers: ReadonlySet<string>): Promise<BillingSummary> {
	const total = (await queryTable(env, "users", { select: "id", limit: 1 })).count;
	const subscribed = new Set<string>();
	await eachPage(env, "subscriptions", { select: "user_id", order: "user_id.asc" }, (row) => {
		const id = text(row.user_id);
		if (id) subscribed.add(id);
	});
	let checkoutUnpaid = 0;
	await eachPage(env, "users", { select: "id,stripe_customer_id", stripe_customer_id: "like.*", order: "id.asc" }, (row) => {
		const id = text(row.id);
		if (id && nullableText(row.stripe_customer_id) && !subscribed.has(id) && !purchasers.has(id)) checkoutUnpaid += 1;
	});
	return { total, subscribed: subscribed.size, creditPurchasers: purchasers.size, checkoutUnpaid };
}

async function eachPage(env: Env, table: string, params: Record<string, string>, visit: (row: Record<string, unknown>) => void) {
	for (let offset = 0; offset <= 1_000_000; offset += 100) {
		const page = await queryTable(env, table, { ...params, limit: 100, offset });
		for (const row of page.data) visit(row);
		if (page.data.length < 100) break;
	}
}

export async function listFilteredUsers(env: Env, search: string, filter: BillingFilter, purchasers: ReadonlySet<string>) {
	const users: AdminUser[] = [];
	const seen = new Set<string>();
	for (let offset = 0; offset <= 1_000_000; offset += 20) {
		const page = await listUsers(env, search, offset);
		for (const user of page.users) {
			if (seen.has(user.id) || !matchesBilling(user, filter, purchasers)) continue;
			seen.add(user.id);
			users.push(user);
		}
		if (!page.hasMore) break;
	}
	return users;
}

export async function listUsers(env: Env, search: string, offset: number) {
	const body = await forgeJson(env, "/admin/api/users", {
		search: search.slice(0, 200),
		offset,
	});
	const users = Array.isArray(body.users) ? body.users.flatMap(parseUser) : [];
	const seen = new Set<string>();
	return {
		users: users.filter((user) => {
			if (seen.has(user.id)) return false;
			seen.add(user.id);
			return true;
		}),
		hasMore: body.hasMore === true,
	};
}

export async function findBilling(env: Env, email: string, id: string): Promise<AdminUser | null> {
	for (let offset = 0; offset < 100; offset += 20) {
		const page = await listUsers(env, email, offset);
		const hit = page.users.find((user) => user.id === id);
		if (hit) return hit;
		if (!page.hasMore) break;
	}
	return null;
}

export async function userProfile(env: Env, id: string): Promise<UserProfile | null> {
	const result = await queryTable(env, "users", {
		select: "id,name,email,avatar_url,google_id,stripe_customer_id,created_at,updated_at,email_verified_at,signup_device",
		id: `eq.${id}`,
		limit: 1,
	});
	const row = result.data[0];
	if (!row || text(row.id) !== id) return null;
	const avatar = nullableText(row.avatar_url);
	return {
		id,
		name: text(row.name),
		email: text(row.email),
		avatarUrl: avatar && /^https:\/\//.test(avatar) ? avatar : null,
		stripeCustomerId: nullableText(row.stripe_customer_id),
		createdAt: text(row.created_at),
		updatedAt: text(row.updated_at),
		emailVerifiedAt: nullableText(row.email_verified_at),
		googleLinked: Boolean(nullableText(row.google_id)),
		country: countryName(parseSignupDevice(nullableText(row.signup_device))?.country),
	};
}

export type LatestModel = {
	assetId: string;
	assetName: string;
	userId: string;
	email: string;
	name: string;
	country: string | null;
	purchasedCredits: boolean;
	subscribed: boolean;
	gamingId: string;
	createdAt: string;
	latestExport: { format: string; createdAt: string } | null;
	hasThumbnail: boolean;
};

export async function latestModels(env: Env, offset: number) {
	const seen = new Set<string>();
	const models: { assetId: string; modelId: string; createdAt: string }[] = [];
	await eachPage(env, "models", { select: "id,asset_id,created_at", order: "created_at.desc,id.desc" }, (row) => {
		const assetId = text(row.asset_id);
		const modelId = text(row.id);
		if (assetId && modelId && !seen.has(assetId)) {
			seen.add(assetId);
			models.push({ assetId, modelId, createdAt: text(row.created_at) });
		}
	});
	const assets = new Map<string, Record<string, unknown>>();
	await eachPage(env, "assets", { select: "id,user_id,name,thumbnail_storage_key,meta", order: "id.asc" }, (row) => {
		if (isVisibleAsset(row.meta)) assets.set(text(row.id), row);
	});
	const visible = models.filter((model) => assets.has(model.assetId));
	const page = visible.slice(offset, offset + 20);
	const userIds = page.map((model) => text(assets.get(model.assetId)!.user_id));
	const [exportRecords, users, configs, previews, purchases, subscriptions] = await Promise.all([
		latestModelExports(env, page.map((model) => model.assetId)),
		queryIn(env, "users", "id", userIds, "id,email,name,signup_device", "id.asc"),
		queryIn(env, "game_configs", "asset_id", page.map((model) => model.assetId), "asset_id,gaming_id", "asset_id.asc,gaming_id.asc"),
		queryIn(env, "model_previews", "model_id", page.map((model) => model.modelId), "model_id,images", "model_id.asc"),
		queryIn(env, "credit_grants", "user_id", userIds, "user_id,source", "user_id.asc"),
		queryIn(env, "subscriptions", "user_id", userIds, "user_id,status", "user_id.asc"),
	]);
	const purchasers = new Set(purchases.filter((row) => row.source === "purchase").map((row) => text(row.user_id)));
	const subscribers = new Set(subscriptions.filter((row) => nullableText(row.status)).map((row) => text(row.user_id)));
	const usersById = new Map(users.map((row) => [text(row.id), row]));
	const configsByAsset = new Map<string, string[]>();
	for (const config of configs) {
		const assetId = text(config.asset_id);
		const gamingId = text(config.gaming_id);
		if (gamingId && gamingId !== "java.entity.mythicmobs") configsByAsset.set(assetId, [...(configsByAsset.get(assetId) ?? []), gamingId]);
	}
	const previewsByModel = new Map(previews.map((row) => [text(row.model_id), previewMain(row.images)]));
	const rows = page.map((model): LatestModel | null => {
		const asset = assets.get(model.assetId)!;
		const userId = text(asset.user_id);
		const user = usersById.get(userId);
		if (!user) return null;
		const ids = configsByAsset.get(model.assetId) ?? [];
		return {
			assetId: model.assetId,
			assetName: text(asset.name) || "未命名",
			userId,
			email: text(user.email),
			name: text(user.name),
			country: countryName(parseSignupDevice(nullableText(user.signup_device))?.country),
			purchasedCredits: purchasers.has(userId),
			subscribed: subscribers.has(userId),
			gamingId: ids.length === 1 ? ids[0] : "modeling.generic",
			createdAt: model.createdAt,
			latestExport: exportRecords.get(model.assetId) ?? null,
			hasThumbnail: Boolean(previewsByModel.get(model.modelId) || nullableText(asset.thumbnail_storage_key)),
		};
	});
	return { models: rows.filter((row): row is LatestModel => row !== null), total: visible.length };
}

const EXPORT_FORMATS = ["bbmodel", "glb", "java", "bedrock", "modelengine", "java-item", "java-block"];

async function latestModelExports(env: Env, assetIds: string[]) {
	const keys = new Map<string, { assetId: string; format: string }>();
	for (const assetId of assetIds) {
		for (const format of EXPORT_FORMATS) keys.set(`model-export:${assetId}:${format}`, { assetId, format });
	}
	const rows = await queryIn(env, "kvs", "key", [...keys.keys()], "key,value,created_at", "key.asc");
	const latest = new Map<string, { format: string; createdAt: string }>();
	for (const row of rows) {
		const match = keys.get(text(row.key));
		let createdAt = text(row.created_at);
		if (typeof row.value === "string") {
			try {
				const value: unknown = JSON.parse(row.value);
				if (isRecord(value) && typeof value.updated_at === "string" && value.updated_at) createdAt = value.updated_at;
			} catch {
				// Older records may not contain JSON.
			}
		}
		if (!match || !createdAt) continue;
		const previous = latest.get(match.assetId);
		if (!previous || createdAt > previous.createdAt || (createdAt === previous.createdAt && match.format < previous.format)) {
			latest.set(match.assetId, { format: match.format, createdAt });
		}
	}
	return latest;
}

async function queryIn(env: Env, table: string, column: string, values: string[], select: string, order: string) {
	const unique = [...new Set(values.filter(Boolean))];
	const rows: Record<string, unknown>[] = [];
	for (let i = 0; i < unique.length; i += 200) {
		await eachPage(env, table, { select, [column]: `in.${JSON.stringify(unique.slice(i, i + 200))}`, order }, (row) => rows.push(row));
	}
	return rows;
}

export async function visibleAssetCounts(env: Env, userIds: string[]) {
	const counts = new Map(userIds.map((userId) => [userId, 0]));
	const ids = [...counts.keys()];
	for (let i = 0; i < ids.length; i += 200) {
		const batch = ids.slice(i, i + 200);
		for (let offset = 0; ; offset += 100) {
			const page = await queryTable(env, "assets", {
				select: "user_id,meta",
				user_id: `in.${JSON.stringify(batch)}`,
				order: "id.asc",
				limit: 100,
				offset,
			});
			for (const row of page.data) {
				const id = text(row.user_id);
				if (counts.has(id) && isVisibleAsset(row.meta)) counts.set(id, counts.get(id)! + 1);
			}
			if (page.data.length < 100) break;
		}
	}
	return counts;
}

export type SignupRecord = { ip: string | null; device: SignupDevice | null };

export async function userSignups(env: Env, userIds: string[]): Promise<Map<string, SignupRecord>> {
	const wanted = new Set(userIds.filter((id) => id.length > 0));
	const found = new Map<string, SignupRecord>();
	const ids = [...wanted];
	for (let i = 0; i < ids.length; i += 200) {
		const batch = ids.slice(i, i + 200);
		for (let offset = 0; ; offset += 100) {
			const page = await queryTable(env, "users", {
				select: "id,signup_ip,signup_device",
				id: `in.${JSON.stringify(batch)}`,
				order: "created_at.desc,id.desc",
				limit: 100,
				offset,
			});
			for (const row of page.data) {
				const id = text(row.id);
				if (!wanted.has(id) || found.has(id)) continue;
				found.set(id, {
					ip: present(nullableText(row.signup_ip)),
					device: parseSignupDevice(nullableText(row.signup_device)),
				});
			}
			if (page.data.length < 100) break;
		}
	}
	return found;
}

function present(value: string | null): string | null {
	const trimmed = value?.trim() ?? "";
	if (!trimmed) return null;
	return trimmed.length > 80 ? trimmed.slice(0, 80) : trimmed;
}

export async function userAssets(env: Env, userId: string, offset: number) {
	const rows = await assetPages(env, userId, "id,name,status,prompt,cube_count,bone_count,error_message,created_at,updated_at,thumbnail_storage_key,meta", "updated_at.desc,id.desc");
	const visible = rows.flatMap((row) => (isVisibleAsset(row.meta) ? toAssetRow(row) : []));
	const page = visible.slice(offset, offset + 20);
	const previews = await latestModelPreview(env, page.map((asset) => asset.id));
	const assets = page.map((asset) => ({
		...asset,
		hasThumbnail: previews.has(asset.id) || asset.hasThumbnail,
	}));
	return {
		assets,
		count: visible.length,
		internalCount: rows.length - visible.length,
		offset,
	};
}

async function latestModelPreview(env: Env, assetIds: string[]) {
	const latest = new Map<string, string>();
	for (let i = 0; i < assetIds.length; i += 100) {
		const batch = assetIds.slice(i, i + 100);
		const wanted = new Set(batch);
		for (let offset = 0; offset <= 1_000_000; offset += 100) {
			const result = await queryTable(env, "models", {
				select: "id,asset_id",
				asset_id: `in.${JSON.stringify(batch)}`,
				order: "created_at.desc,id.desc",
				limit: 100,
				offset,
			});
			for (const row of result.data) {
				const assetId = text(row.asset_id);
				if (wanted.has(assetId) && !latest.has(assetId)) latest.set(assetId, text(row.id));
			}
			if (result.data.length < 100 || batch.every((id) => latest.has(id))) break;
		}
	}
	const assetsByModel = new Map([...latest].filter(([, modelId]) => modelId).map(([assetId, modelId]) => [modelId, assetId]));
	const modelIds = [...assetsByModel.keys()];
	const previews = new Set<string>();
	for (let i = 0; i < modelIds.length; i += 100) {
		const batch = modelIds.slice(i, i + 100);
		const seen = new Set<string>();
		for (let offset = 0; offset <= 1_000_000; offset += 100) {
			const result = await queryTable(env, "model_previews", {
				select: "model_id,images",
				model_id: `in.${JSON.stringify(batch)}`,
				order: "model_id.asc",
				limit: 100,
				offset,
			});
			for (const row of result.data) {
				const modelId = text(row.model_id);
				const assetId = assetsByModel.get(modelId);
				if (!assetId || seen.has(modelId)) continue;
				seen.add(modelId);
				if (previewMain(row.images)) previews.add(assetId);
			}
			if (result.data.length < 100 || seen.size === batch.length) break;
		}
	}
	return previews;
}

function previewMain(value: unknown): string | null {
	if (typeof value === "string") {
		try {
			return previewMain(JSON.parse(value) as unknown);
		} catch {
			return null;
		}
	}
	if (!isRecord(value)) return null;
	const main = value.main;
	return typeof main === "string" && main.length > 0 ? main : null;
}

async function assetPages(env: Env, userId: string, select: string, order: string) {
	const rows: Record<string, unknown>[] = [];
	for (let offset = 0; offset <= 1_000_000; offset += 100) {
		const result = await queryTable(env, "assets", {
			select,
			user_id: `eq.${userId}`,
			order,
			limit: 100,
			offset,
		});
		rows.push(...result.data);
		if (result.data.length < 100) break;
	}
	return rows;
}

function toAssetRow(row: Record<string, unknown>): AssetRow[] {
	const id = text(row.id);
	if (!id) return [];
	return [{
		id,
		name: text(row.name) || "未命名",
		status: text(row.status) || "unknown",
		prompt: text(row.prompt),
		cubeCount: nullableNumber(row.cube_count),
		boneCount: nullableNumber(row.bone_count),
		errorMessage: nullableText(row.error_message),
		createdAt: text(row.created_at),
		updatedAt: text(row.updated_at),
		hasThumbnail: Boolean(nullableText(row.thumbnail_storage_key)),
	}];
}

function isVisibleAsset(meta: unknown) {
	if (typeof meta !== "string" || meta.length === 0) return true;
	try {
		const parsed: unknown = JSON.parse(meta);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return true;
		const record = parsed as Record<string, unknown>;
		return record.internalTask !== true && record.targetAssetId === undefined;
	} catch {
		return true;
	}
}

export async function userRows(env: Env, table: "subscriptions" | "plan_grants" | "credit_grants", userId: string, order: string) {
	const result = await queryTable(env, table, {
		select: selectFor(table),
		user_id: `eq.${userId}`,
		order,
		limit: 20,
	});
	return result.data;
}

export async function issueDashboardAccess(env: Env, email: string) {
	const base = forgeBase(env);
	const response = await forge(env, "/api/admin/dashboard-access", {
		method: "POST",
		json: { email },
	});
	const body = await readBody(response);
	if (!response.ok) throw new ForgeError(response.status, safeMessage(response.status, body));
	const url = typeof body.url === "string" ? body.url : "";
	const expiresIn = typeof body.expiresIn === "number" ? body.expiresIn : 60;
	if (!isAccessUrl(url, base)) throw new ForgeError(502, "登录链接无效。");
	return { url, expiresIn };
}

export async function assetThumbnail(env: Env, assetId: string) {
	return forge(env, `/admin/api/assets/${assetId}/thumbnail`);
}

async function queryTable(env: Env, table: string, params: Record<string, string | number>): Promise<QueryResult> {
	if (!TABLES.has(table)) throw new ForgeError(400, "不支持查询这张表。");
	const body = await forgeJson(env, `/admin/api/db/tables/${table}`, params);
	const count = typeof body.count === "number" ? body.count : 0;
	const data = Array.isArray(body.data) ? body.data.filter(isRecord) : [];
	return { data, count };
}

function selectFor(table: "subscriptions" | "plan_grants" | "credit_grants"): string {
	if (table === "subscriptions") {
		return "id,status,stripe_price_id,current_period_start,current_period_end,cancel_at_period_end,cancel_at,created_at,updated_at";
	}
	if (table === "plan_grants") {
		return "id,plan,starts_at,ends_at,credits_per_period,reason,created_at,revoked_at,revoke_reason";
	}
	return "id,amount,source,reason,created_at,revoked_at,revoke_reason";
}

async function forgeJson(env: Env, path: string, params: Record<string, string | number>) {
	const response = await forge(env, path, { params });
	const body = await readBody(response);
	if (!response.ok) throw new ForgeError(response.status, safeMessage(response.status, body));
	return body;
}

async function forge(env: Env, path: string, init: { method?: string; params?: Record<string, string | number>; json?: unknown } = {}) {
	const url = new URL(path, forgeBase(env));
	for (const [key, value] of Object.entries(init.params ?? {})) url.searchParams.set(key, String(value));
	const headers = new Headers({
		Accept: init.json === undefined ? "*/*" : "application/json",
		Authorization: `Bearer ${env.ADMIN_KEY}`,
	});
	if (init.json !== undefined) headers.set("Content-Type", "application/json");
	try {
		return await fetch(url, {
			method: init.method ?? "GET",
			headers,
			body: init.json === undefined ? undefined : JSON.stringify(init.json),
			cache: "no-store",
			redirect: "manual",
			signal: AbortSignal.timeout(20_000),
		});
	} catch {
		throw new ForgeError(504, "连接 BlockyForge 超时或失败。");
	}
}

function forgeBase(env: Env): string {
	const base = env.BLOCKYFORGE_URL?.replace(/\/$/, "");
	if (!base || !env.ADMIN_KEY) throw new ForgeError(503, "未配置 BLOCKYFORGE_URL 或 ADMIN_KEY。");
	return base;
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
	if (response.status >= 300 && response.status < 400) {
		throw new ForgeError(502, "BlockyForge 返回了意外的重定向。");
	}
	const type = response.headers.get("content-type") ?? "";
	const textBody = await response.text();
	if (!type.includes("json")) {
		if (!response.ok) {
			const missing = response.status === 404 ? "BlockyForge 没有这个接口。" : `BlockyForge 返回 ${response.status}。`;
			throw new ForgeError(response.status, missing);
		}
		return {};
	}
	if (!textBody) return {};
	try {
		const parsed: unknown = JSON.parse(textBody);
		return isRecord(parsed) ? parsed : {};
	} catch {
		throw new ForgeError(response.status || 502, "BlockyForge 返回了无法解析的响应。");
	}
}

function safeMessage(status: number, body: Record<string, unknown>): string {
	const raw = typeof body.error === "string" ? body.error : "";
	if (raw && raw.length < 180 && !/bearer|admin_key|token=/i.test(raw)) return raw;
	if (status === 401) return "管理员密钥被拒绝。";
	if (status === 404) return "没有找到记录。";
	if (status === 429) return "请求过于频繁，请稍后再试。";
	if (status === 503) return "BlockyForge 尚未配置管理员密钥。";
	return `BlockyForge 返回 ${status}。`;
}

function isAccessUrl(value: string, base: string): boolean {
	try {
		const url = new URL(value);
		const origin = new URL(base);
		return url.origin === origin.origin && url.pathname === "/auth/admin-access" && url.searchParams.has("token");
	} catch {
		return false;
	}
}

function parseUser(value: unknown): AdminUser[] {
	if (!isRecord(value) || !text(value.id) || !text(value.email)) return [];
	const source = value.planSource;
	return [{
		id: text(value.id),
		name: text(value.name),
		email: text(value.email),
		createdAt: text(value.createdAt),
		stripeCustomerId: nullableText(value.stripeCustomerId),
		subscriptionStatus: nullableText(value.subscriptionStatus),
		assetCount: nullableNumber(value.assetCount) ?? 0,
		currentCredits: nullableNumber(value.currentCredits) ?? 0,
		creditLimit: nullableNumber(value.creditLimit) ?? 0,
		plan: text(value.plan) || "Free",
		planSource: source === "manual" || source === "stripe" ? source : null,
	}];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
