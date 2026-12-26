export type SlaAlertLevel = 'OK' | 'D-15' | 'D-5' | 'D-1' | 'VENCIDO';

const MS_PER_CALENDAR_DAY = 24 * 60 * 60 * 1000;

function toUtcMidnightMs(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Centralized calendar-day deadline service (Art. 97, Decreto Estadual RJ nº 49.289/2024).
 * ALL statutory SLAs (30 days, 90 days, 12 months) are calculated strictly in calendar days.
 */
export class CalendarDeadlineService {
  /**
   * Adds an exact number of calendar days to a date (UTC-normalized).
   */
  static addCalendarDays(startDate: Date, days: number): Date {
    const baseMs = toUtcMidnightMs(startDate);
    return new Date(baseMs + days * MS_PER_CALENDAR_DAY);
  }

  /**
   * Adds calendar months while clamping end-of-month properly (e.g., Jan 31 + 1m -> Feb 28/29).
   */
  static addCalendarMonths(startDate: Date, months: number): Date {
    const year = startDate.getUTCFullYear();
    const month = startDate.getUTCMonth();
    const day = startDate.getUTCDate();

    const targetMonthIndex = month + months;
    const targetYear = year + Math.floor(targetMonthIndex / 12);
    const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
    const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(day, lastDayOfTargetMonth);

    return new Date(Date.UTC(targetYear, normalizedMonth, clampedDay));
  }

  /**
   * Difference in whole calendar days: (to - from).
   */
  static diffInCalendarDays(fromDate: Date, toDate: Date): number {
    return Math.round((toUtcMidnightMs(toDate) - toUtcMidnightMs(fromDate)) / MS_PER_CALENDAR_DAY);
  }

  /**
   * Returns remaining calendar days until dueDate (negative means overdue).
   */
  static remainingCalendarDays(dueDate: Date, referenceDate: Date = new Date()): number {
    return this.diffInCalendarDays(referenceDate, dueDate);
  }

  /**
   * Computes statutory escalation alert level: D-15, D-5, D-1, VENCIDO or OK.
   */
  static classifyAlertLevel(dueDate: Date, referenceDate: Date = new Date()): SlaAlertLevel {
    const remaining = this.remainingCalendarDays(dueDate, referenceDate);
    if (remaining < 0) return 'VENCIDO';
    if (remaining <= 1) return 'D-1';
    if (remaining <= 5) return 'D-5';
    if (remaining <= 15) return 'D-15';
    return 'OK';
  }

  /**
   * Checks whether at least `requiredDays` full calendar days have elapsed since `startDate`.
   */
  static hasElapsedCalendarDays(
    startDate: Date,
    requiredDays: number,
    referenceDate: Date = new Date(),
  ): boolean {
    return this.diffInCalendarDays(startDate, referenceDate) >= requiredDays;
  }

  /**
   * Checks whether at least `requiredMonths` calendar months have elapsed since `startDate`.
   */
  static hasElapsedCalendarMonths(
    startDate: Date,
    requiredMonths: number,
    referenceDate: Date = new Date(),
  ): boolean {
    const threshold = this.addCalendarMonths(startDate, requiredMonths);
    return toUtcMidnightMs(referenceDate) >= toUtcMidnightMs(threshold);
  }

  /**
   * Returns December 31 of the specified reference year (Annual Inventory deadline - Art. 56 II).
   */
  static annualInventoryDeadline(year: number): Date {
    return new Date(Date.UTC(year, 11, 31));
  }
}

export const STATUTORY_SLAS = {
  WAREHOUSE_INCORPORATION_DAYS: 90, // Art. 38
  UA_ACQUISITION_NOTICE_DAYS: 30, // Art. 41
  RELOCATION_GESTOR_AWARENESS_DAYS: 30, // Art. 53 §único
  AGENT_OFFBOARDING_DAYS: 30, // Art. 11
  GESTOR_EXONERATION_DAYS: 30, // Art. 12
  EXTERNAL_TRANSFER_DAYS: 90, // Art. 67 §único
  SISLOG_SHOWCASE_MIN_DAYS: 30, // Art. 84 §1º
  TRANSITORY_ACCOUNT_MAX_MONTHS: 12, // Art. 83 §§1º-2º
  CONVENTION_GRACE_REEVALUATION_DAYS: 365, // Art. 27
} as const;
