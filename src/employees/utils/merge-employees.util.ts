import { normalizeKey, normalizeName } from 'src/authors/utils/normalize-name';

/**
 * Pure rules of the one-off Employee → User merge
 * (prisma/scripts/merge-employees.ts). Deleted with the `employees` table.
 */

export const COLLABORATOR_ROLE = 'Colaborador';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface MergeEmployee {
  id: string;
  name: string;
  position: string | null;
  department: string;
  isActive: boolean;
  branchId: string;
  userId: string | null;
  /** Assigned devices + vehicles + current safeguards of both kinds. */
  holdings: number;
}

export interface MergeUser {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  position: string | null;
  primaryBranchId: string | null;
  departmentId: string | null;
  /** Empty = global user. */
  branchIds: string[];
}

/** Reviewed row of the CSV; names are only informative. */
export interface MergeRow {
  employeeId: string;
  action: string;
  userId: string;
  email: string;
  role: string;
  department: string;
  position: string;
}

export interface DepartmentRef {
  branchId: string;
  name: string;
}

export interface MergeLink {
  userId: string;
  employeeIds: string[];
  connectBranchIds: string[];
  position?: string;
  primaryBranchId?: string;
  department?: DepartmentRef;
}

export interface MergeCreate {
  employeeIds: string[];
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  branchIds: string[];
  position: string | null;
  primaryBranchId: string;
  department: DepartmentRef | null;
}

export interface MergePlan {
  errors: string[];
  warnings: string[];
  links: MergeLink[];
  creates: MergeCreate[];
}

/** Compares people's names ignoring case, spacing and accents. */
export const personKey = (name: string) =>
  normalizeKey(name).normalize('NFD').replace(/[̀-ͯ]/g, '');

/** The only user with the same name and access to the branch, or null. */
export function suggestUser(employee: MergeEmployee, users: MergeUser[]) {
  const matches = users.filter(
    (u) =>
      personKey(u.name) === personKey(employee.name) &&
      (u.branchIds.length === 0 || u.branchIds.includes(employee.branchId)),
  );
  return matches.length === 1 ? matches[0] : null;
}

interface Entry {
  employee: MergeEmployee;
  row: MergeRow;
}

/** Where the person really works first: active, then with equipment. */
const byRelevance = (a: Entry, b: Entry) =>
  Number(b.employee.isActive) - Number(a.employee.isActive) ||
  b.employee.holdings - a.employee.holdings;

const departmentOf = ({ employee, row }: Entry): DepartmentRef | null => {
  const name = normalizeName(row.department);
  return name ? { branchId: employee.branchId, name } : null;
};

/**
 * Turns the reviewed file into changes. Any error means nothing is applied.
 * Employees already linked are skipped, so it can run again.
 */
export function planMerge(
  rows: MergeRow[],
  employees: MergeEmployee[],
  users: MergeUser[],
  roleNames: string[],
): MergePlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const userByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));

  const seen = new Set<string>();
  const linkGroups = new Map<string, Entry[]>();
  const createGroups = new Map<string, Entry[]>();
  const add = (groups: Map<string, Entry[]>, key: string, entry: Entry) =>
    groups.set(key, [...(groups.get(key) ?? []), entry]);

  for (const row of rows) {
    const employee = employeeById.get(row.employeeId);
    if (!employee) {
      errors.push(`Empleado desconocido: ${row.employeeId || '(vacío)'}`);
      continue;
    }
    const who = `${employee.name} (${employee.id})`;
    if (seen.has(employee.id)) {
      errors.push(`${who}: aparece más de una vez`);
      continue;
    }
    seen.add(employee.id);
    if (employee.userId) continue;

    if (normalizeName(row.department).length > 100) {
      errors.push(`${who}: departamento de más de 100 caracteres`);
    }

    const action = row.action.trim().toUpperCase();
    if (action === 'LINK') {
      const userId = row.userId.trim();
      if (!userById.has(userId)) {
        errors.push(`${who}: LINK con userId vacío o inexistente`);
        continue;
      }
      add(linkGroups, userId, { employee, row });
    } else if (action === 'CREATE') {
      let email = row.email.trim().toLowerCase();
      if (!email && !employee.isActive) {
        email = `baja-${employee.id}@dyra.invalid`;
      }
      if (!EMAIL.test(email) || email.length > 254) {
        errors.push(`${who}: falta un correo válido`);
        continue;
      }
      if (userByEmail.has(email)) {
        errors.push(`${who}: ese correo ya tiene cuenta; usa LINK`);
        continue;
      }
      const role = row.role.trim() || COLLABORATOR_ROLE;
      if (!roleNames.includes(role)) {
        errors.push(`${who}: el rol "${role}" no existe`);
        continue;
      }
      add(createGroups, email, { employee, row });
    } else {
      errors.push(`${who}: la acción debe ser LINK o CREATE`);
    }
  }

  for (const employee of employees) {
    if (!employee.userId && !seen.has(employee.id)) {
      errors.push(`${employee.name} (${employee.id}): falta en el archivo`);
    }
  }

  // Includes employees linked by an earlier run.
  const assertOneHolder = (who: string, people: MergeEmployee[]) => {
    if (people.filter((e) => e.holdings > 0).length > 1) {
      errors.push(
        `${who}: más de uno de sus registros tiene equipo o responsiva vigente; resuélvelo antes en el panel`,
      );
    }
  };

  const links: MergeLink[] = [];
  for (const [userId, entries] of linkGroups) {
    const user = userById.get(userId)!;
    entries.sort(byRelevance);
    assertOneHolder(user.name, [
      ...entries.map((e) => e.employee),
      ...employees.filter((e) => e.userId === userId),
    ]);

    const link: MergeLink = {
      userId,
      employeeIds: entries.map((e) => e.employee.id),
      // Connecting a branch to a global user would shrink their access.
      connectBranchIds:
        user.branchIds.length === 0
          ? []
          : [
              ...new Set(
                entries
                  .filter((e) => e.employee.isActive)
                  .map((e) => e.employee.branchId),
              ),
            ].filter((id) => !user.branchIds.includes(id)),
    };

    const main = entries[0];
    // A former employee's data says nothing about their current place.
    if (main.employee.isActive) {
      if (!user.isActive) {
        warnings.push(
          `${user.name}: empleado activo ligado a una cuenta inactiva (no se activa)`,
        );
      }
      const position = normalizeName(main.row.position);
      if (!user.position && position) link.position = position;
      if (!user.primaryBranchId) {
        link.primaryBranchId = main.employee.branchId;
      }
      const home = user.primaryBranchId ?? main.employee.branchId;
      if (home !== main.employee.branchId) {
        warnings.push(
          `${user.name}: su sucursal base no es la de su registro de empleado`,
        );
      }
      const department = departmentOf(main);
      if (!user.departmentId && department && home === main.employee.branchId) {
        link.department = department;
      }
    }
    links.push(link);
  }

  const creates: MergeCreate[] = [];
  for (const [email, entries] of createGroups) {
    entries.sort(byRelevance);
    const main = entries[0];
    const people = entries.map((e) => e.employee);
    // The same email joins several records only if it's the same person.
    if (new Set(people.map((e) => personKey(e.name))).size > 1) {
      errors.push(
        `${email}: correo repetido en personas distintas (${people.map((e) => e.name).join(', ')})`,
      );
      continue;
    }
    const roles = new Set(
      entries.map((e) => e.row.role.trim() || COLLABORATOR_ROLE),
    );
    if (roles.size > 1) {
      errors.push(`${main.employee.name}: sus registros piden roles distintos`);
      continue;
    }
    assertOneHolder(main.employee.name, people);

    const isActive = main.employee.isActive;
    creates.push({
      employeeIds: people.map((e) => e.id),
      name: normalizeName(main.employee.name),
      email,
      role: [...roles][0],
      isActive,
      // Former jobs don't give access to their branch.
      branchIds: [
        ...new Set(
          people.filter((e) => e.isActive === isActive).map((e) => e.branchId),
        ),
      ],
      position: normalizeName(main.row.position) || null,
      primaryBranchId: main.employee.branchId,
      department: departmentOf(main),
    });
  }

  return { errors, warnings, links, creates };
}
