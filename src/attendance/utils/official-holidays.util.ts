/**
 * Mandatory rest days of the Ley Federal del Trabajo (art. 74), by year.
 * Election days (art. 74 fr. IX) depend on each election calendar and are
 * left to be added by hand.
 */
export interface OfficialHoliday {
  /** YYYY-MM-DD */
  date: string;
  name: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (year: number, month: number, day: number) =>
  `${year}-${pad(month)}-${pad(day)}`;

/** Day of the month of the nth Monday (1-based) of `month` (1-12). */
const nthMonday = (year: number, month: number, nth: number) => {
  const weekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const firstMonday = 1 + ((8 - weekday) % 7);
  return firstMonday + (nth - 1) * 7;
};

/** Federal executive power changes hands every six years (2024, 2030…). */
const isTransmissionYear = (year: number) =>
  year >= 2024 && (year - 2024) % 6 === 0;

export function officialHolidays(year: number): OfficialHoliday[] {
  const days: OfficialHoliday[] = [
    { date: ymd(year, 1, 1), name: 'Año Nuevo' },
    {
      date: ymd(year, 2, nthMonday(year, 2, 1)),
      name: 'Día de la Constitución',
    },
    {
      date: ymd(year, 3, nthMonday(year, 3, 3)),
      name: 'Natalicio de Benito Juárez',
    },
    { date: ymd(year, 5, 1), name: 'Día del Trabajo' },
    { date: ymd(year, 9, 16), name: 'Día de la Independencia' },
    {
      date: ymd(year, 11, nthMonday(year, 11, 3)),
      name: 'Día de la Revolución',
    },
    { date: ymd(year, 12, 25), name: 'Navidad' },
  ];
  if (isTransmissionYear(year)) {
    days.push({
      date: ymd(year, 10, 1),
      name: 'Transmisión del Poder Ejecutivo Federal',
    });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}
