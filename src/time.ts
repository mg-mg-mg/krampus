// KST formatting (the page shows KST; data-utc keeps the original UTC ISO string).

const kstFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export interface KstParts {
  date: string;
  hm: string;
  hms: string;
}

export function kstParts(iso: string): KstParts {
  const parts: Record<string, string> = {};
  for (const part of kstFormatter.formatToParts(new Date(iso))) {
    parts[part.type] = part.value;
  }
  const year = parts.year ?? "0000";
  const month = parts.month ?? "00";
  const day = parts.day ?? "00";
  const hour = parts.hour === "24" ? "00" : (parts.hour ?? "00");
  const minute = parts.minute ?? "00";
  const second = parts.second ?? "00";
  return {
    date: `${year}-${month}-${day}`,
    hm: `${hour}:${minute}`,
    hms: `${hour}:${minute}:${second}`,
  };
}

/** "2026-12-26 23:59 KST" */
export function kstStamp(iso: string): string {
  const parts = kstParts(iso);
  return `${parts.date} ${parts.hm} KST`;
}

/** "23:59:00 KST" */
export function kstTime(iso: string): string {
  return `${kstParts(iso).hms} KST`;
}

/** "2026-12-26" */
export function kstDate(iso: string): string {
  return kstParts(iso).date;
}

/** Next 23:59 KST (= 14:59 UTC) strictly after `after`, as a UTC ISO string. */
export function nextNightlyRun(after: Date): string {
  const candidate = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), 14, 59, 0));
  if (candidate.getTime() <= after.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate.toISOString();
}

/** run-YYYYMMDD-HHMM in KST. */
export function runIdFor(at: Date): string {
  const parts = kstParts(at.toISOString());
  return `run-${parts.date.replace(/-/g, "")}-${parts.hm.replace(":", "")}`;
}
