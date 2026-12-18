import {
  MergeEmployee,
  MergeRow,
  MergeUser,
  planMerge,
  suggestUser,
} from './merge-employees.util';

const A = 'branch-a';
const B = 'branch-b';
const ROLES = ['Colaborador', 'Usuario'];

const employee = (overrides: Partial<MergeEmployee> = {}): MergeEmployee => ({
  id: 'emp-1',
  name: 'Ana López',
  position: 'Química',
  department: 'Laboratorio',
  isActive: true,
  branchId: A,
  userId: null,
  holdings: 0,
  ...overrides,
});

const user = (overrides: Partial<MergeUser> = {}): MergeUser => ({
  id: 'user-1',
  name: 'Ana López',
  email: 'ana@dyra.com',
  isActive: true,
  position: null,
  primaryBranchId: null,
  departmentId: null,
  branchIds: [A],
  ...overrides,
});

const row = (overrides: Partial<MergeRow> = {}): MergeRow => ({
  employeeId: 'emp-1',
  action: 'CREATE',
  userId: '',
  email: 'nueva@dyra.com',
  role: '',
  department: 'Laboratorio',
  position: 'Química',
  ...overrides,
});

const link = (overrides: Partial<MergeRow> = {}) =>
  row({ action: 'LINK', userId: 'user-1', email: '', ...overrides });

describe('suggestUser', () => {
  it('matches the name ignoring accents, case and spacing', () => {
    const match = user({ name: ' ana  LOPEZ ' });
    expect(suggestUser(employee(), [match])).toBe(match);
  });

  it('suggests nobody for another branch or several matches', () => {
    expect(suggestUser(employee(), [user({ branchIds: [B] })])).toBeNull();
    expect(
      suggestUser(employee(), [user(), user({ id: 'user-2' })]),
    ).toBeNull();
  });
});

describe('planMerge', () => {
  it('creates a collaborator account', () => {
    const plan = planMerge([row()], [employee()], [], ROLES);
    expect(plan.errors).toEqual([]);
    expect(plan.creates).toEqual([
      {
        employeeIds: ['emp-1'],
        name: 'Ana López',
        email: 'nueva@dyra.com',
        role: 'Colaborador',
        isActive: true,
        branchIds: [A],
        position: 'Química',
        primaryBranchId: A,
        department: { branchId: A, name: 'Laboratorio' },
      },
    ]);
  });

  it('gives a former employee an inactive account without a real email', () => {
    const { errors, creates } = planMerge(
      [row({ email: '' })],
      [employee({ isActive: false })],
      [],
      ROLES,
    );
    expect(errors).toEqual([]);
    expect(creates[0]).toMatchObject({
      isActive: false,
      email: 'baja-emp-1@dyra.invalid',
    });
  });

  it('joins two records of the same person by email', () => {
    const { errors, creates } = planMerge(
      [row(), row({ employeeId: 'emp-2', email: 'NUEVA@dyra.com ' })],
      [employee(), employee({ id: 'emp-2', branchId: B, holdings: 2 })],
      [],
      ROLES,
    );
    expect(errors).toEqual([]);
    expect(creates).toHaveLength(1);
    // Based where the equipment is.
    expect(creates[0]).toMatchObject({
      employeeIds: ['emp-2', 'emp-1'],
      primaryBranchId: B,
      branchIds: [B, A],
    });
  });

  it.each([
    ['a missing email', [row({ email: '' })]],
    ['an email that already has an account', [row({ email: 'ANA@dyra.com' })]],
    ['an unknown role', [row({ role: 'Jefe' })]],
    ['an unknown action', [row({ action: '' })]],
    ['a LINK without user', [link({ userId: 'ghost' })]],
    ['a repeated row', [row(), row()]],
    ['an unknown employee', [row(), row({ employeeId: 'ghost' })]],
    ['a missing employee', []],
  ])('rejects %s', (_label, rows) => {
    expect(
      planMerge(rows, [employee()], [user()], ROLES).errors.length,
    ).toBeGreaterThan(0);
  });

  it('rejects one email for different people', () => {
    const { errors, creates } = planMerge(
      [row(), row({ employeeId: 'emp-2' })],
      [employee(), employee({ id: 'emp-2', name: 'Luis Pérez' })],
      [],
      ROLES,
    );
    expect(errors).toHaveLength(1);
    expect(creates).toEqual([]);
  });

  it('stops when two records of a person hold equipment', () => {
    const people = [
      employee({ holdings: 1 }),
      employee({ id: 'emp-2', branchId: B, holdings: 1 }),
    ];
    expect(
      planMerge(
        [link(), link({ employeeId: 'emp-2' })],
        people,
        [user()],
        ROLES,
      ).errors,
    ).toHaveLength(1);

    // Also against a record linked by an earlier run.
    people[1].userId = 'user-1';
    expect(planMerge([link()], people, [user()], ROLES).errors).toHaveLength(1);
  });

  it('only fills what the linked user is missing', () => {
    const [filled] = planMerge([link()], [employee()], [user()], ROLES).links;
    expect(filled).toEqual({
      userId: 'user-1',
      employeeIds: ['emp-1'],
      connectBranchIds: [],
      position: 'Química',
      primaryBranchId: A,
      department: { branchId: A, name: 'Laboratorio' },
    });

    const placed = user({
      position: 'Jefa',
      primaryBranchId: B,
      branchIds: [B],
    });
    const { links, warnings } = planMerge(
      [link()],
      [employee()],
      [placed],
      ROLES,
    );
    expect(links[0]).toEqual({
      userId: 'user-1',
      employeeIds: ['emp-1'],
      connectBranchIds: [A],
    });
    expect(warnings).toHaveLength(1);
  });

  it('keeps the access of a global user', () => {
    const { links } = planMerge(
      [link()],
      [employee()],
      [user({ branchIds: [] })],
      ROLES,
    );
    expect(links[0].connectBranchIds).toEqual([]);
  });

  it('only links a former employee, without access or placement', () => {
    const { links } = planMerge(
      [link()],
      [employee({ isActive: false, branchId: B })],
      [user()],
      ROLES,
    );
    expect(links[0]).toEqual({
      userId: 'user-1',
      employeeIds: ['emp-1'],
      connectBranchIds: [],
    });
  });

  it('does nothing for employees already linked', () => {
    expect(
      planMerge([row()], [employee({ userId: 'user-9' })], [], ROLES),
    ).toEqual({ errors: [], warnings: [], links: [], creates: [] });
  });
});
