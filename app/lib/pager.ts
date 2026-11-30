import { pageOffset } from "./http";

export const PAGE_SIZE = 20;

export function requestedPage(params: URLSearchParams): number {
	const page = params.get("page");
	if (page && /^[1-9]\d{0,4}$/.test(page)) {
		const value = Number(page);
		return value <= 50_000 ? value : 1;
	}
	const offset = pageOffset(params.get("offset"));
	return Math.floor(offset / PAGE_SIZE) + 1;
}

export function pageWindow(current: number, pages: number): (number | "gap")[] {
	if (pages <= 1) return [1];
	if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
	const wanted = new Set<number>([1, pages, current - 2, current - 1, current, current + 1, current + 2]);
	if (current <= 4) {
		for (let page = 1; page <= Math.min(pages, 5); page += 1) wanted.add(page);
	}
	if (current >= pages - 3) {
		for (let page = Math.max(1, pages - 4); page <= pages; page += 1) wanted.add(page);
	}
	const sorted = [...wanted].filter((page) => page >= 1 && page <= pages).sort((left, right) => left - right);
	const items: (number | "gap")[] = [];
	for (const page of sorted) {
		const previous = items.at(-1);
		if (typeof previous === "number" && page - previous > 1) items.push("gap");
		items.push(page);
	}
	return items;
}
