// Umami 内部统计服务；配置沿用旧版用户页的做法（内部服务，key 不外发）。
const umami = {
	url: "https://umami.razertory.com",
	key: "umami_Aau8fBNAly8HN9By5uD3fY49THFrAFm7",
	siteId: "90ffcd1f-5869-4ba8-8f3c-efbb7f55e4e6",
};

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// 每天（北京时间，含今天为不完整日）的独立访客数（UV）。
export async function umamiDailyUniques(days: number): Promise<Map<string, number>> {
	const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
	const [y, m, d] = todayKey.split("-").map(Number);
	const todayStartMs = Date.UTC(y, m - 1, d) - TZ_OFFSET_MS;
	const endAt = Date.now();
	const entries = await Promise.all(
		Array.from({ length: days }, (_, i) => {
			const startMs = todayStartMs - (days - 1 - i) * DAY_MS;
			return dayUniques(startMs, Math.min(startMs + DAY_MS, endAt)).then((uv) => [todayKeyOf(startMs), uv] as const);
		}),
	);
	return new Map(entries);
}

function todayKeyOf(startMs: number): string {
	const shifted = startMs + TZ_OFFSET_MS;
	const date = new Date(shifted);
	return date.toISOString().slice(0, 10);
}

async function dayUniques(startAt: number, endAt: number): Promise<number> {
	try {
		const url = new URL(`/api/websites/${umami.siteId}/stats`, umami.url);
		url.searchParams.set("startAt", String(startAt));
		url.searchParams.set("endAt", String(endAt));
		const response = await fetch(url, {
			headers: { Accept: "application/json", Authorization: `Bearer ${umami.key}` },
			cache: "no-store",
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) return 0;
		const body: unknown = await response.json();
		if (typeof body !== "object" || body === null) return 0;
		const record = body as Record<string, unknown>;
		const uv = record.uniques ?? record.visitors;
		return typeof uv === "number" && Number.isFinite(uv) ? uv : 0;
	} catch {
		return 0;
	}
}
