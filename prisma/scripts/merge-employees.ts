/**
 * One-off: gives every Employee a User (Employee.userId) before inventory moves
 * to User. The file holds personal data: keep it outside the repo and delete it
 * when done.
 *
 *   npx ts-node -r tsconfig-paths/register prisma/scripts/merge-employees.ts report --file <path.csv>
 *   ... review the CSV by hand (accion, userId, correo, rol, departamento, puesto) ...
 *   npx ts-node -r tsconfig-paths/register prisma/scripts/merge-employees.ts apply --file <path.csv>            # dry run
 *   npx ts-node -r tsconfig-paths/register prisma/scripts/merge-employees.ts apply --file <path.csv> --confirm
 *
 * Writing to a non-local database also needs `--host <database host>`.
 */
import 'dotenv/config';
import { randomBytes } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { isAbsolute, relative, resolve } from 'path';
import { parseArgs } from 'util';
import * as bcrypt from 'bcrypt';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as XLSX from 'xlsx';
import { normalizeKey } from 'src/authors/utils/normalize-name';
import {
  COLLABORATOR_ROLE,
  DepartmentRef,
  MergeEmployee,
  MergeRow,
  personKey,
  planMerge,
  suggestUser,
} from 'src/employees/utils/merge-employees.util';
import { lockOrgChart } from 'src/org-chart/utils/org-hierarchy.util';

type Db = Prisma.TransactionClient;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function load(db: Db) {
  const employees = await db.employee.findMany({
    include: {
      branch: { select: { name: true } },
      _count: {
        select: {
          devices: true,
          vehicles: true,
          safeguards: { where: { supersededAt: null } },
          vehicleSafeguards: { where: { supersededAt: null } },
        },
      },
    },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
  });
  const users = await db.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      position: true,
      primaryBranchId: true,
      departmentId: true,
      branches: { select: { id: true } },
    },
  });
  return {
    employees: employees.map(({ _count, ...e }) => ({
      ...e,
      counts: _count,
      holdings:
        _count.devices +
        _count.vehicles +
        _count.safeguards +
        _count.vehicleSafeguards,
    })),
    users: users.map(({ branches, ...u }) => ({
      ...u,
      branchIds: branches.map((b) => b.id),
    })),
  };
}

/** A leading quote keeps Excel from running a name as a formula. */
const cell = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
const uncell = (value: unknown) =>
  (typeof value === 'string' ? value : '').trim().replace(/^'(?=[=+\-@])/, '');

async function report(file: string) {
  const inRepo = relative(process.cwd(), file);
  if (!inRepo.startsWith('..') && !isAbsolute(inRepo)) {
    throw new Error(
      'El archivo tiene datos personales: guárdalo fuera del repo',
    );
  }
  if (existsSync(file))
    throw new Error('El archivo ya existe; no se sobrescribe');

  const { employees, users } = await load(prisma);
  const pending = employees.filter((e) => !e.userId);
  const sameName = (e: MergeEmployee) =>
    pending.filter((o) => personKey(o.name) === personKey(e.name)).length > 1;

  const rows = pending.map((e) => {
    const suggested = suggestUser(e, users);
    return {
      employeeId: e.id,
      nombre: cell(e.name),
      sucursal: cell(e.branch.name),
      activo: e.isActive ? 'SI' : 'NO',
      departamento: cell(e.department),
      puesto: cell(e.position ?? ''),
      equipos: e.counts.devices,
      vehiculos: e.counts.vehicles,
      responsivas_vigentes: e.counts.safeguards + e.counts.vehicleSafeguards,
      usuario_sugerido: cell(suggested?.name ?? ''),
      accion: suggested ? 'LINK' : 'CREATE',
      userId: suggested?.id ?? '',
      correo: '',
      rol: suggested ? '' : COLLABORATOR_ROLE,
      aviso: sameName(e)
        ? 'Nombre repetido: si es la misma persona, usa el mismo correo o userId'
        : '',
    };
  });
  const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
  writeFileSync(file, `﻿${csv}`, { flag: 'wx' });

  const linked = rows.filter((r) => r.accion === 'LINK').length;
  console.log(
    `${rows.length} empleado(s) por ligar: ${linked} LINK, ${rows.length - linked} CREATE (${employees.length - pending.length} ya ligados)`,
  );
  console.log(`Archivo: ${file}`);

  const customRoles = await prisma.role.findMany({
    where: {
      name: { notIn: ['Administrador', 'Usuario', 'Soporte TI'] },
      permissions: { some: { action: { startsWith: 'employees:' } } },
    },
    select: {
      name: true,
      permissions: {
        where: { action: { startsWith: 'employees:' } },
        select: { action: true },
      },
    },
  });
  for (const role of customRoles) {
    console.log(
      `Rol personalizado con permisos de empleados: ${role.name} (${role.permissions.map((p) => p.action).join(', ')})`,
    );
  }
}

function readRows(file: string): MergeRow[] {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  if (text.includes('�')) {
    throw new Error('El archivo no está en UTF-8; guárdalo como "CSV UTF-8"');
  }
  const book = XLSX.read(text, { type: 'string', raw: true });
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    book.Sheets[book.SheetNames[0]],
    { defval: '', raw: true },
  );
  const required = [
    'employeeId',
    'accion',
    'userId',
    'correo',
    'rol',
    'departamento',
    'puesto',
  ];
  const missing = required.filter((c) => rows.length > 0 && !(c in rows[0]));
  if (missing.length) throw new Error(`Faltan columnas: ${missing.join(', ')}`);
  return rows.map((r) => ({
    employeeId: uncell(r.employeeId),
    action: uncell(r.accion),
    userId: uncell(r.userId),
    email: uncell(r.correo),
    role: uncell(r.rol),
    department: uncell(r.departamento),
    position: uncell(r.puesto),
  }));
}

async function departmentId(tx: Db, { branchId, name }: DepartmentRef) {
  const nameKey = normalizeKey(name);
  const { id } = await tx.department.upsert({
    where: { branchId_nameKey: { branchId, nameKey } },
    update: {},
    create: { branchId, name, nameKey },
    select: { id: true },
  });
  return id;
}

async function apply(file: string, confirm: boolean) {
  const rows = readRows(file);
  await prisma.$transaction(
    async (tx) => {
      await lockOrgChart(tx);
      const { employees, users } = await load(tx);
      const roles = await tx.role.findMany({
        select: { id: true, name: true },
      });
      const plan = planMerge(
        rows,
        employees,
        users,
        roles.map((r) => r.name),
      );

      for (const warning of plan.warnings) console.log(`AVISO  ${warning}`);
      for (const error of plan.errors) console.log(`ERROR  ${error}`);
      if (plan.errors.length) {
        throw new Error(`${plan.errors.length} error(es): no se aplicó nada`);
      }
      const userName = new Map(users.map((u) => [u.id, u.name]));
      for (const l of plan.links) {
        console.log(
          `LINK   ${userName.get(l.userId)} ← ${l.employeeIds.length} registro(s)`,
        );
      }
      for (const c of plan.creates) {
        console.log(
          `CREATE ${c.name} · ${c.role}${c.isActive ? '' : ' · inactivo'} ← ${c.employeeIds.length} registro(s)`,
        );
      }
      if (!confirm) {
        console.log(
          'Simulación: no se escribió nada. Usa --confirm para aplicar.',
        );
        return;
      }

      for (const l of plan.links) {
        await tx.user.update({
          where: { id: l.userId },
          data: {
            branches: { connect: l.connectBranchIds.map((id) => ({ id })) },
            ...(l.position && { position: l.position }),
            ...(l.primaryBranchId && {
              primaryBranch: { connect: { id: l.primaryBranchId } },
            }),
            ...(l.department && {
              department: {
                connect: { id: await departmentId(tx, l.department) },
              },
            }),
            employees: { connect: l.employeeIds.map((id) => ({ id })) },
          },
        });
      }
      for (const c of plan.creates) {
        await tx.user.create({
          data: {
            name: c.name,
            email: c.email,
            // Nobody knows it: people enter through "¿Olvidaste tu contraseña?".
            password: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
            isActive: c.isActive,
            position: c.position,
            role: { connect: { id: roles.find((r) => r.name === c.role)!.id } },
            branches: { connect: c.branchIds.map((id) => ({ id })) },
            primaryBranch: { connect: { id: c.primaryBranchId } },
            ...(c.department && {
              department: {
                connect: { id: await departmentId(tx, c.department) },
              },
            }),
            employees: { connect: c.employeeIds.map((id) => ({ id })) },
          },
        });
      }
      const left = await tx.employee.count({ where: { userId: null } });
      console.log(`✅ Aplicado. Empleados sin usuario: ${left}`);
    },
    { timeout: 120_000 },
  );
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: 'string' },
      host: { type: 'string' },
      confirm: { type: 'boolean', default: false },
    },
  });
  if (!values.file) throw new Error('Falta --file <ruta.csv>');
  const file = resolve(values.file);
  const host = new URL(process.env.DATABASE_URL ?? '').hostname;
  console.log(`Base de datos: ${host}`);

  if (positionals[0] === 'report') return report(file);
  if (positionals[0] === 'apply') {
    const isLocal = ['localhost', '127.0.0.1'].includes(host);
    if (values.confirm && !isLocal && values.host !== host) {
      throw new Error('Base no local: confirma con --host <host de la base>');
    }
    return apply(file, values.confirm);
  }
  throw new Error('Uso: merge-employees.ts report|apply --file <ruta.csv>');
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
