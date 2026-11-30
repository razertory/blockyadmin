export type SignupDevice = {
	summary: string | null;
	userAgent: string | null;
	language: string | null;
	fingerprint: string | null;
	country: string | null;
	raw: string | null;
};

const FIELD_MAX = 500;

export function parseSignupDevice(value: string | null): SignupDevice | null {
	const trimmed = value?.trim() ?? "";
	if (!trimmed) return null;
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
			const record = parsed as Record<string, unknown>;
			const userAgent = clip(record["User-Agent"]);
			const language = clip(record["Accept-Language"]);
			const fingerprint = clip(record.fingerprint);
			const country = countryCode(record["CF-IPCountry"]);
			if (userAgent || language || fingerprint || country) {
				return { summary: userAgent ? deviceSummary(userAgent) : null, userAgent, language, fingerprint, country, raw: null };
			}
		}
	} catch {
		// Stored value is not the canonical JSON object.
	}
	const raw = clip(trimmed);
	return raw ? { summary: null, userAgent: null, language: null, fingerprint: null, country: null, raw } : null;
}

function countryCode(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const code = value.trim().toUpperCase();
	if (code === "T1" || /^[A-Z]{2}$/.test(code)) return code;
	return null;
}

function clip(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return trimmed.length > FIELD_MAX ? `${trimmed.slice(0, FIELD_MAX)}…` : trimmed;
}

function deviceSummary(userAgent: string): string | null {
	const os = /iPhone|iPad|iPod/.test(userAgent)
		? "iOS"
		: /Android/.test(userAgent)
			? "Android"
			: /CrOS/.test(userAgent)
				? "ChromeOS"
				: /Windows/.test(userAgent)
					? "Windows"
					: /Mac OS X/.test(userAgent)
						? "macOS"
						: /Linux/.test(userAgent)
							? "Linux"
							: null;
	const browser = /Edg\//.test(userAgent)
		? "Edge"
		: /OPR\/|Opera/.test(userAgent)
			? "Opera"
			: /Firefox\/|FxiOS\//.test(userAgent)
				? "Firefox"
				: /CriOS\//.test(userAgent)
					? "Chrome"
					: /Chrome\//.test(userAgent)
						? "Chrome"
						: /Version\/.+Safari\//.test(userAgent)
							? "Safari"
							: null;
	const parts = [os, browser].filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join(" · ") : null;
}
