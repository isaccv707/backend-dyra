import { Injectable } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { userBranchFilter } from 'src/common/utils/branch-access.util';
import { BUSINESS_TIMEZONE } from 'src/tickets/constants/business-hours';
import { resolveRange } from '../attendance.shared';
import { AttendanceSummaryQueryDto } from '../dto/find-attendance.dto';
import { AttendanceQueryService } from './attendance-query.service';

const TYPE_LABEL = {
  CHECK_IN: 'Entrada',
  CHECK_OUT: 'Salida',
  BREAK_START: 'Inicio de pausa',
  BREAK_END: 'Fin de pausa',
} as const;
const MODE_LABEL = { ONSITE: 'Presencial', REMOTE: 'Remoto' } as const;
const STATUS_LABEL = {
  VALID: 'Válida',
  FLAGGED: 'Por revisar',
  ADJUSTED: 'Ajustada',
  REJECTED: 'Rechazada',
} as const;
const DAY_STATUS_LABEL = {
  NO_SCHEDULE: 'Sin turno',
  REST: 'Descanso',
  HOLIDAY: 'Feriado',
  PENDING: 'Pendiente',
  ABSENT: 'Falta',
  JUSTIFIED: 'Falta justificada',
  LEAVE: 'Permiso',
  MISSING_CHECK_IN: 'Sin entrada',
  LATE: 'Retardo',
  ON_TIME: 'A tiempo',
} as const;
const LEAVE_LABEL = {
  PERMISSION: 'Permiso',
  VACATION: 'Vacaciones',
  SICK_LEAVE: 'Incapacidad',
} as const;
const SOURCE_LABEL = { DEVICE: 'Dispositivo', MANUAL: 'Manual' } as const;
const FLAG_LABEL = {
  OUTSIDE_GEOFENCE: 'Fuera de la sucursal',
  LOW_ACCURACY: 'Baja precisión',
  CLOCK_SKEW: 'Reloj desfasado',
  MISSING_EVIDENCE: 'Sin evidencia',
  SUSPICIOUS_LOCATION: 'Ubicación sospechosa',
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Day 0 of Excel's 1900 date system (with its leap-year quirk). */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

const wallClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Excel serial (days since 1899-12-30) of an instant as read on a wall clock
 * in BUSINESS_TIMEZONE: Excel dates carry no zone, so 09:00 local stays 09:00.
 */
export function toExcelDateTime(date: Date): number {
  const p = Object.fromEntries(
    wallClock.formatToParts(date).map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return (local - EXCEL_EPOCH_MS) / DAY_MS;
}

/** Excel serial of a `YYYY-MM-DD` local day. */
export function toExcelDate(dateOnly: string): number {
  return (Date.parse(`${dateOnly}T00:00:00Z`) - EXCEL_EPOCH_MS) / DAY_MS;
}

/** Minutes as an Excel duration (fraction of a day), summable with [h]:mm. */
export const toExcelDuration = (minutes: number) => minutes / (24 * 60);

const FORMAT = {
  duration: '[h]:mm',
  date: 'dd/mm/yyyy',
  time: 'hh:mm',
  dateTime: 'dd/mm/yyyy hh:mm',
} as const;

/** Sheet whose numeric cells under the given headers get a number format. */
export function sheetWithFormats(
  rows: Record<string, unknown>[],
  formats: Record<string, string>,
): XLSX.WorkSheet {
  const sheet = XLSX.utils.json_to_sheet(rows);
  if (!sheet['!ref']) return sheet;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  for (let c = range.s.c; c <= range.e.c; c++) {
    const header = sheet[XLSX.utils.encode_cell({ r: 0, c })] as
      XLSX.CellObject | undefined;
    const format = header ? formats[String(header.v)] : undefined;
    if (!format) continue;
    for (let r = 1; r <= range.e.r; r++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })] as
        XLSX.CellObject | undefined;
      if (cell?.t === 'n') cell.z = format;
    }
  }
  return sheet;
}

const time = (date: Date | null) => (date ? toExcelDateTime(date) : '');

/** Excel export: summary per user/day and every punch of the range. */
@Injectable()
export class AttendanceExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly query: AttendanceQueryService,
  ) {}

  async export(dto: AttendanceSummaryQueryDto, user: RequestUser) {
    const range = resolveRange(dto.from, dto.to);
    const [summary, records] = await Promise.all([
      this.query.summary({ ...dto, from: range.from, to: range.to }, user),
      this.prisma.attendanceRecord.findMany({
        where: {
          ...userBranchFilter(user, dto.branchId),
          ...(dto.userId && { userId: dto.userId }),
          recordedAt: { gte: range.gte, lt: range.lt },
        },
        orderBy: [{ user: { name: 'asc' } }, { recordedAt: 'asc' }],
        include: {
          user: { select: { name: true } },
          branch: { select: { name: true } },
          adjustedBy: { select: { name: true } },
          createdBy: { select: { name: true } },
          zone: { select: { name: true } },
        },
      }),
    ]);

    const summaryRows = summary.days.map((d) => ({
      Usuario: d.userName,
      Fecha: toExcelDate(d.date),
      Estado: d.leaveType
        ? LEAVE_LABEL[d.leaveType]
        : DAY_STATUS_LABEL[d.status],
      Justificado: d.justified ? 'Sí' : 'No',
      Modalidad: MODE_LABEL[d.mode],
      Turno: d.scheduleName ?? '',
      'Entrada esperada': time(d.scheduledStart),
      'Salida esperada': time(d.scheduledEnd),
      'Primera entrada': time(d.firstCheckIn),
      'Última salida': time(d.lastCheckOut),
      'Horas trabajadas': toExcelDuration(d.workedMinutes),
      Pausas: toExcelDuration(d.breakMinutes),
      'Comida no registrada (min)': d.mealDeductedMinutes,
      'Horas esperadas': toExcelDuration(d.expectedMinutes),
      'Horas extra': toExcelDuration(d.overtimeMinutes),
      'Retardo (min)': d.lateMinutes,
      'Salida anticipada (min)': d.earlyLeaveMinutes,
      Sesiones: d.sessions,
      Incompleta: d.incomplete ? 'Sí' : 'No',
      'Por revisar': d.flaggedCount,
    }));

    const totalRows = summary.users.map((u) => ({
      Usuario: u.userName,
      'Horas esperadas': toExcelDuration(u.expectedMinutes),
      'Horas trabajadas': toExcelDuration(u.workedMinutes),
      'Horas extra': toExcelDuration(u.overtimeMinutes),
      'Días trabajados': u.daysWorked,
      Faltas: u.absences,
      Justificados: u.justifiedCount,
      'Días de permiso': u.leaveDays,
      Retardos: u.lateCount,
      'Minutos de retardo': u.lateMinutes,
      'Salidas anticipadas': u.earlyLeaveCount,
      'Minutos de salida anticipada': u.earlyLeaveMinutes,
      'Sesiones incompletas': u.incompleteSessions,
      'Por revisar': u.flaggedCount,
    }));

    const recordRows = records.map((r) => ({
      Usuario: r.user.name,
      Sucursal: r.branch.name,
      Tipo: TYPE_LABEL[r.type],
      'Fecha y hora': toExcelDateTime(r.recordedAt),
      Estatus: STATUS_LABEL[r.status],
      Origen: SOURCE_LABEL[r.source],
      Modalidad: MODE_LABEL[r.workMode ?? 'ONSITE'],
      Zona: r.zone?.name ?? '',
      Foto: r.photoPublicId ? 'Sí' : 'No',
      Latitud: r.latitude ?? '',
      Longitud: r.longitude ?? '',
      'Precisión (m)': r.accuracyM ?? '',
      'Distancia (m)': r.distanceM ?? '',
      Alertas: r.flags.map((f) => FLAG_LABEL[f]).join(', '),
      Notas: r.notes ?? '',
      'Registrada por': r.createdBy?.name ?? '',
      'Revisada por': r.adjustedBy?.name ?? '',
      'Motivo de revisión': r.adjustmentReason ?? '',
      'Hora original': time(r.originalRecordedAt),
    }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      sheetWithFormats(totalRows, {
        'Horas esperadas': FORMAT.duration,
        'Horas trabajadas': FORMAT.duration,
        'Horas extra': FORMAT.duration,
      }),
      'Totales',
    );
    XLSX.utils.book_append_sheet(
      workbook,
      sheetWithFormats(summaryRows, {
        Fecha: FORMAT.date,
        'Entrada esperada': FORMAT.time,
        'Salida esperada': FORMAT.time,
        'Primera entrada': FORMAT.time,
        'Última salida': FORMAT.time,
        'Horas trabajadas': FORMAT.duration,
        Pausas: FORMAT.duration,
        'Horas esperadas': FORMAT.duration,
        'Horas extra': FORMAT.duration,
      }),
      'Por día',
    );
    XLSX.utils.book_append_sheet(
      workbook,
      sheetWithFormats(recordRows, {
        'Fecha y hora': FORMAT.dateTime,
        'Hora original': FORMAT.dateTime,
      }),
      'Checadas',
    );

    const buffer = XLSX.write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;

    return { buffer, filename: `asistencia-${range.from}-a-${range.to}.xlsx` };
  }
}
