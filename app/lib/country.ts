const regionNames = new Intl.DisplayNames(["zh-Hans"], { type: "region" });

export function countryName(code: string | null | undefined) {
	const normalized = code?.trim().toUpperCase() ?? "";
	if (!normalized) return null;
	if (normalized === "XX") return "未知";
	if (normalized === "T1") return "Tor";
	try {
		return regionNames.of(normalized) ?? normalized;
	} catch {
		return normalized;
	}
}
