const MONTHS_SHORT_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

const MONTHS_FULL_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const WEEKDAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export function getTodayDateKey(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const dt = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateKey;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDayHeader(dateKey: string, todayKey?: string): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateKey;
  }

  const weekday = WEEKDAYS_ES[date.getUTCDay()];
  const day = date.getUTCDate();
  const month = MONTHS_SHORT_ES[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const refToday = todayKey ?? getTodayDateKey();
  const refYear = Number.parseInt(refToday.slice(0, 4), 10);
  const base =
    !Number.isNaN(refYear) && year !== refYear
      ? `${weekday} ${day} ${month} ${year}`
      : `${weekday} ${day} ${month}`;

  if (dateKey === refToday) {
    return `Hoy · ${base}`;
  }
  if (dateKey === addDaysToDateKey(refToday, 1)) {
    return `Mañana · ${base}`;
  }
  return base;
}

export function formatShortDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateKey;
  }
  const weekday = WEEKDAYS_ES[date.getUTCDay()];
  const day = date.getUTCDate();
  const month = MONTHS_SHORT_ES[date.getUTCMonth()];
  return `${weekday} ${day} ${month}`;
}

export function formatMonthYear(year: number, month1To12: number): string {
  const monthName = MONTHS_FULL_ES[month1To12 - 1] ?? String(month1To12);
  return `${monthName} ${year}`;
}

export function formatCompactDayHeader(
  dateKey: string,
  todayKey?: string
): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateKey;
  }
  const refToday = todayKey ?? getTodayDateKey();
  if (dateKey === refToday) {
    return 'Hoy';
  }
  if (dateKey === addDaysToDateKey(refToday, 1)) {
    return 'Mañana';
  }
  const weekday = WEEKDAYS_ES[date.getUTCDay()];
  const day = date.getUTCDate();
  const month = MONTHS_SHORT_ES[date.getUTCMonth()];
  const capMonth = month.charAt(0).toUpperCase() + month.slice(1);
  return `${weekday} ${day} ${capMonth}`;
}

/**
 * Uppercase industrial editorial day label for `RadarScreen` Row 2 and `CalendarScreen` drawer
 * (e.g. `JUE 28 ENE`, or `HOY · JUE 28 ENE` when viewing today).
 */
export function formatRadarDayLabel(
  dateKey: string,
  todayKey?: string
): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateKey.toUpperCase();
  }
  const weekday = WEEKDAYS_ES[date.getUTCDay()].toUpperCase();
  const day = date.getUTCDate();
  const month = MONTHS_SHORT_ES[date.getUTCMonth()].toUpperCase();
  const year = date.getUTCFullYear();
  const refToday = todayKey ?? getTodayDateKey();
  const refYear = Number.parseInt(refToday.slice(0, 4), 10);
  const base =
    !Number.isNaN(refYear) && year !== refYear
      ? `${weekday} ${day} ${month} ${year}`
      : `${weekday} ${day} ${month}`;

  if (dateKey === refToday) {
    return `HOY · ${base}`;
  }
  return base;
}

export function formatEventTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function formatEventDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  const weekday = WEEKDAYS_ES[date.getDay()];
  const day = date.getDate();
  const month = MONTHS_SHORT_ES[date.getMonth()];
  const year = date.getFullYear();
  const currentYear = new Date().getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const yearSuffix = year !== currentYear ? ` ${year}` : '';
  return `${weekday} ${day} ${month}${yearSuffix} · ${hours}:${minutes}`;
}

export function formatFestivalDates(startDate: string, endDate: string): string {
  const start = new Date(`${startDate}T12:00:00Z`);
  const end = new Date(`${endDate}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startDate} – ${endDate}`;
  }

  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();
  const startMonth = MONTHS_SHORT_ES[start.getUTCMonth()];
  const endMonth = MONTHS_SHORT_ES[end.getUTCMonth()];
  const year = start.getUTCFullYear();

  if (startDate === endDate) {
    return `${startDay} ${startMonth} ${year}`;
  }
  if (startMonth === endMonth) {
    return `${startDay}–${endDay} ${startMonth} ${year}`;
  }
  return `${startDay} ${startMonth} – ${endDay} ${endMonth} ${year}`;
}

export function formatDistanceKm(distanceKm: number): string {
  if (distanceKm < 1) {
    return '< 1 km';
  }
  if (distanceKm < 20) {
    return `${distanceKm.toFixed(1)} km`;
  }
  return `${Math.round(distanceKm)} km`;
}

export interface NormalizedTicketInfo {
  label: string | null;
  soldOut: boolean;
  isFree: boolean;
}

/**
 * Returns false for generic blog agenda URLs (like Conciertos Ultrasónicos) that
 * are not direct event/ticket pages.
 */
export function isDirectTicketUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return false;
  if (/conciertosultrasonicos\.blogspot\./i.test(trimmed)) return false;
  return true;
}

const SOLD_OUT_PATTERN =
  /(?:entradas?\s+agotadas?|agotad[oa]s?|sold\s*out|sarrerak\s+agortuta|agortuta|aforo\s+completo|sin\s+entradas)/i;

const FREE_PATTERN =
  /^(?:gratis|gratuita?o?|entrada\s+libre|entrada\s+gratuita|acceso\s+libre|libre|doan|dohainik|free|0(?:[.,]00?)?\s*€?)$/i;

function stripTrailingZeroDecimals(numStr: string): string {
  return numStr.replace(/[.,]00?$/, '').replace('.', ',');
}

/**
 * Standardizes raw ticket strings from live sources (Ultrasónicos, Kulturklik, mock)
 * into a concise uniform label + clean `soldOut` / `isFree` flags.
 */
export function parseTicketInfo(
  rawPriceLabel?: string,
  explicitSoldOut?: boolean
): NormalizedTicketInfo {
  const raw = (rawPriceLabel ?? '').trim();
  const soldOut = Boolean(explicitSoldOut || (raw && SOLD_OUT_PATTERN.test(raw)));

  if (!raw) {
    return {
      label: soldOut ? 'Agotadas' : null,
      soldOut,
      isFree: false,
    };
  }

  // Strip sold-out parentheticals/phrases and boilerplate like "+ gastos", "anticipada", "Abono"
  let cleaned = raw
    .replace(/\([^)]*(?:agotad|sold\s*out|agortu|completo)[^)]*\)/gi, ' ')
    .replace(
      /(?:[·\-/,]|\s)*(?:entradas?\s+agotadas?|agotad[oa]s?|sold\s*out|sarrerak\s+agortuta|agortuta|aforo\s+completo|sin\s+entradas)/gi,
      ' '
    )
    .replace(/\+\s*gast[os]+(?:\s+de\s+gesti[oó]n)?/gi, '')
    .replace(/\b(?:en\s+taquilla|en\s+puerta|anticipada|taquilla|puerta|ant\.|taq\.|seg[uú]n\s+zona|abono|general|entrada|entradas)\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[·\-/.,\s]+|[·\-/.,\s]+$/g, '')
    .trim();

  if (!cleaned) {
    return {
      label: soldOut ? 'Agotadas' : null,
      soldOut,
      isFree: false,
    };
  }

  // Standardize free variants -> "Gratis" ONLY when no positive numeric price is present
  // (avoids misclassifying e.g. "15 € (niños gratis)" as free)
  const hasPositivePrice = /(?:[€£$]\s*[1-9]\d*(?:[.,]\d+)?|[1-9]\d*(?:[.,]\d+)?\s*[€£$])/.test(
    cleaned
  );
  if (
    !hasPositivePrice &&
    (FREE_PATTERN.test(cleaned) ||
      /\b(?:entrada\s+libre|entrada\s+gratuita|gratis|gratuita|doan|dohainik)\b/i.test(
        raw
      ))
  ) {
    return { label: 'Gratis', soldOut, isFree: true };
  }

  if (!hasPositivePrice && /invitaci[oó]n|gonbidapen/i.test(raw)) {
    return { label: 'Invit.', soldOut, isFree: true };
  }

  if (!hasPositivePrice && /voluntad|taquilla\s+inversa/i.test(raw)) {
    return { label: 'Voluntad', soldOut, isFree: false };
  }

  // "entre 15 € y 25 €" -> "15-25 €"
  const rangeMatch = cleaned.match(
    /(?:entre\s+)?(\d+(?:[.,]\d+)?)\s*([€£$]?)\s*(?:y|-|–)\s*(\d+(?:[.,]\d+)?)\s*([€£$])/i
  );
  if (rangeMatch) {
    const low = stripTrailingZeroDecimals(rangeMatch[1]);
    const high = stripTrailingZeroDecimals(rangeMatch[3]);
    const currency = rangeMatch[4] || rangeMatch[2] || '€';
    return { label: `${low}-${high} ${currency}`, soldOut, isFree: false };
  }

  // "12 € / 15 €" or "12/15€" -> "12/15 €"
  const slashMatch = cleaned.match(
    /(\d+(?:[.,]\d+)?)\s*([€£$]?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*([€£$]?)/
  );
  if (slashMatch) {
    const a = stripTrailingZeroDecimals(slashMatch[1]);
    const b = stripTrailingZeroDecimals(slashMatch[3]);
    const currency = slashMatch[4] || slashMatch[2] || '€';
    return { label: `${a}/${b} ${currency}`, soldOut, isFree: false };
  }

  // "a partir de 18 €" / "desde 18 €" / "desde £20" -> "18 €+"
  const fromMatch = cleaned.match(
    /(?:a\s+partir\s+de|desde)\s*(?:([€£$])\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*([€£$])?)/i
  );
  if (fromMatch) {
    const rawVal = fromMatch[2] || fromMatch[3];
    const currency = fromMatch[1] || fromMatch[4] || '€';
    const val = stripTrailingZeroDecimals(rawVal);
    return { label: `${val} ${currency}+`, soldOut, isFree: false };
  }

  // Single numeric price: "22,00 €", "28 £", "£28", "€20", "$35" -> "22 €"
  const singleMatch = cleaned.match(
    /(?:([€£$])\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*([€£$]))/
  );
  if (singleMatch) {
    const rawNum = singleMatch[2] || singleMatch[3];
    const currency = singleMatch[1] || singleMatch[4] || '€';
    const numVal = Number.parseFloat(rawNum.replace(',', '.'));
    if (numVal === 0) {
      return { label: 'Gratis', soldOut, isFree: true };
    }
    const val = stripTrailingZeroDecimals(rawNum);
    return { label: `${val} ${currency}`, soldOut, isFree: false };
  }

  return {
    label: cleaned.length > 10 ? `${cleaned.slice(0, 9).trim()}…` : cleaned,
    soldOut,
    isFree: false,
  };
}
