import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { MailService } from 'src/mail/mail.service';
import { StudiesService } from 'src/studies/studies.service';
import { UsersService } from 'src/users/users.service';
import { AccessRequestFormHandler } from './handlers/access-request-form.handler';
import { CustomersService } from 'src/customers/customers.service';
import { ClientCreateFormHandler } from './handlers/client-create-form.handler';
import { ClientUpdateFormHandler } from './handlers/client-update-form.handler';
import { ReferenceValuesUpdateFormHandler } from './handlers/reference-values-update-form.handler';
import { SoftwareRemoteFormHandler } from './handlers/software-remote-form.handler';
import { StudyCreateFormHandler } from './handlers/study-create-form.handler';
import { StudyUpdateFormHandler } from './handlers/study-update-form.handler';
import { TicketFormSecretService } from './ticket-form-secret.service';
import { TicketFormsService } from './ticket-forms.service';
import { TICKET_FORM_DEFINITIONS } from './ticket-forms.const';

process.env.TICKET_SECRET_KEY = Buffer.alloc(32, 1).toString('base64');

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const SERVICE_ID = '22222222-2222-4222-8222-222222222222';
const SHEET_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SHEET_ID = '77777777-7777-4777-8777-777777777777';
const STUDY_ID = '44444444-4444-4444-8444-444444444444';
const CHILD_ID = '55555555-5555-4555-8555-555555555555';
const ROLE_ID = '66666666-6666-4666-8666-666666666666';
const CUSTOMER_ID = '77777777-7777-4777-8777-777777777777';

describe('TicketFormsService', () => {
  let service: TicketFormsService;
  let prisma: {
    role: { findUnique: jest.Mock };
    branch: { findUnique: jest.Mock };
    user: { findUnique: jest.Mock };
    priceSheets: { findFirst: jest.Mock };
    study: { findUniqueOrThrow: jest.Mock };
  };
  let studies: Record<
    | 'assertCreatable'
    | 'assertCreatableMany'
    | 'createMany'
    | 'assertUpdatable'
    | 'assertValidPanelChildren'
    | 'assertPriceSheetsBelongToBranch'
    | 'create'
    | 'update'
    | 'setPanelItems'
    | 'replacePrices'
    | 'applyPriceChanges',
    jest.Mock
  >;
  let customers: Record<
    'prepareCreate' | 'create' | 'prepareUpdate' | 'update',
    jest.Mock
  >;
  let users: { create: jest.Mock };
  let mail: { sendAccessGrantedEmail: jest.Mock };

  const actor: RequestUser = {
    id: 'user-1',
    email: 'ti@dyra.com',
    name: 'TI',
    isActive: true,
    branches: [{ id: BRANCH_ID, name: 'Sucursal 1' }],
    role: { id: 'role-1', name: 'Administrador', permissions: [] },
  };
  const context = { branchId: BRANCH_ID, actor, phase: 'request' as const };
  const tx = {} as never;

  const studyForm = {
    name: 'Glucosa',
    serviceId: SERVICE_ID,
    sectionId: 1,
    sampleTypeId: 2,
    units: 'mg/dL',
    decimals: 1,
    studyPrices: [{ priceSheetId: SHEET_ID, price: 120 }],
  };
  const panelForm = {
    name: 'Química sanguínea',
    serviceId: SERVICE_ID,
    sectionId: 1,
    sampleTypeId: 2,
    isPanel: true,
    panelItems: [
      { studyId: CHILD_ID },
      {
        newStudy: {
          name: 'Urea',
          serviceId: SERVICE_ID,
          sectionId: 1,
          sampleTypeId: 2,
        },
      },
    ],
  };

  const storedCustomer = (overrides: Record<string, unknown> = {}) => ({
    id: CUSTOMER_ID,
    name: 'Clínica Sur',
    email: 'compras@clinicasur.mx',
    accountsReceivable: false,
    liquidate: true,
    isActive: true,
    contractAmount: null,
    patientAmount: null,
    startDate: null,
    endDate: null,
    priceSheetId: null,
    priceSheet: null,
    branchId: BRANCH_ID,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    ...overrides,
  });

  beforeEach(async () => {
    prisma = {
      role: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ name: 'Usuario', permissions: [] }),
      },
      branch: { findUnique: jest.fn().mockResolvedValue({ id: BRANCH_ID }) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      priceSheets: { findFirst: jest.fn() },
      study: { findUniqueOrThrow: jest.fn() },
    };
    studies = {
      assertCreatable: jest.fn().mockResolvedValue(undefined),
      assertCreatableMany: jest.fn().mockResolvedValue(undefined),
      createMany: jest.fn().mockResolvedValue([]),
      assertUpdatable: jest.fn(),
      assertValidPanelChildren: jest.fn().mockResolvedValue(undefined),
      assertPriceSheetsBelongToBranch: jest.fn().mockResolvedValue(undefined),
      create: jest.fn(),
      update: jest.fn(),
      setPanelItems: jest.fn().mockResolvedValue([]),
      replacePrices: jest.fn().mockResolvedValue(undefined),
      applyPriceChanges: jest.fn().mockResolvedValue(undefined),
    };
    customers = {
      prepareCreate: jest.fn().mockResolvedValue({}),
      create: jest
        .fn()
        .mockResolvedValue({ id: CUSTOMER_ID, name: 'Clínica Sur' }),
      prepareUpdate: jest.fn().mockResolvedValue({
        current: storedCustomer(),
      }),
      update: jest.fn(),
    };
    users = { create: jest.fn().mockResolvedValue({ id: 'new-user' }) };
    mail = { sendAccessGrantedEmail: jest.fn().mockResolvedValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        TicketFormsService,
        SoftwareRemoteFormHandler,
        AccessRequestFormHandler,
        StudyCreateFormHandler,
        StudyUpdateFormHandler,
        ClientCreateFormHandler,
        ClientUpdateFormHandler,
        ReferenceValuesUpdateFormHandler,
        TicketFormSecretService,
        { provide: PrismaService, useValue: prisma },
        { provide: StudiesService, useValue: studies },
        { provide: CustomersService, useValue: customers },
        { provide: UsersService, useValue: users },
        { provide: MailService, useValue: mail },
      ],
    }).compile();

    service = module.get(TicketFormsService);
  });

  describe('parse', () => {
    it('rechaza campos que el formulario no declara', async () => {
      await expect(
        service.parse(
          'SOFTWARE_REMOTE',
          { teamViewerId: '123', teamViewerPassword: 'abc', password: 'x' },
          context,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('SOFTWARE_REMOTE no genera título y guarda la contraseña cifrada, fuera de data', async () => {
      const parsed = await service.parse(
        'SOFTWARE_REMOTE',
        { teamViewerId: '123 456 789', teamViewerPassword: 'abc123' },
        context,
      );
      expect(parsed).toEqual({
        data: { teamViewerId: '123 456 789' },
        title: undefined,
        secretColumns: {
          encryptedSecret: expect.stringMatching(/^v1:/),
          hasSecret: true,
          secretPurgedAt: null,
        },
      });
      expect(parsed.secretColumns?.encryptedSecret).not.toContain('abc123');
    });

    it('SOFTWARE_REMOTE exige la contraseña de TeamViewer', async () => {
      await expect(
        service.parse(
          'SOFTWARE_REMOTE',
          { teamViewerId: '123 456 789' },
          context,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('STUDY_CREATE valida con las reglas de estudios y genera el título', async () => {
      const parsed = await service.parse('STUDY_CREATE', studyForm, context);

      expect(studies.assertCreatable).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Glucosa', branchId: BRANCH_ID }),
        prisma,
      );
      expect(parsed.title).toBe('Alta de parámetro: Glucosa');
      expect(parsed.data).toMatchObject({ name: 'Glucosa', units: 'mg/dL' });
    });

    it('STUDY_CREATE no acepta el code (lo asigna TI al aprobar)', async () => {
      await expect(
        service.parse('STUDY_CREATE', { ...studyForm, code: 'GLU' }, context),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('un perfil debe traer al menos un hijo', async () => {
      await expect(
        service.parse(
          'STUDY_CREATE',
          { ...panelForm, panelItems: [] },
          context,
        ),
      ).rejects.toThrow('al menos un estudio');
    });

    it('cada hijo es un estudio existente o uno nuevo, no ambos', async () => {
      await expect(
        service.parse(
          'STUDY_CREATE',
          {
            ...panelForm,
            panelItems: [
              { studyId: CHILD_ID, newStudy: panelForm.panelItems[1].newStudy },
            ],
          },
          context,
        ),
      ).rejects.toThrow('solo uno');
    });

    it('valida hijos existentes y nuevos del perfil', async () => {
      const parsed = await service.parse('STUDY_CREATE', panelForm, context);

      expect(studies.assertValidPanelChildren).toHaveBeenCalledWith(
        null,
        BRANCH_ID,
        [CHILD_ID],
        prisma,
      );
      // Los parámetros nuevos se validan juntos (consultas en lote).
      expect(studies.assertCreatableMany).toHaveBeenCalledWith(
        [
          {
            label: 'form.panelItems[1].newStudy',
            dto: expect.objectContaining({ name: 'Urea', isPanel: false }),
          },
        ],
        BRANCH_ID,
        prisma,
      );
      expect(parsed.title).toBe('Alta de perfil: Química Sanguínea');
    });

    it('STUDY_UPDATE exige al menos un cambio', async () => {
      await expect(
        service.parse('STUDY_UPDATE', { studyId: STUDY_ID }, context),
      ).rejects.toThrow('al menos un dato');
    });

    it('STUDY_UPDATE no permite limpiar la sección, sí la técnica', async () => {
      await expect(
        service.parse(
          'STUDY_UPDATE',
          { studyId: STUDY_ID, sectionId: null },
          context,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(studies.assertUpdatable).not.toHaveBeenCalled();

      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });
      const parsed = await service.parse(
        'STUDY_UPDATE',
        { studyId: STUDY_ID, techniqueId: null },
        context,
      );
      expect(parsed.title).toBe('Actualización de parámetro: GLU Glucosa');
      expect(parsed.data).toEqual({ studyId: STUDY_ID, techniqueId: null });
    });

    it('STUDY_UPDATE rechaza un estudio de otra sucursal', async () => {
      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: 'other-branch',
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });

      await expect(
        service.parse(
          'STUDY_UPDATE',
          { studyId: STUDY_ID, units: 'g/L' },
          context,
        ),
      ).rejects.toThrow('otra sucursal');
    });

    const accessForm = {
      fullName: 'Ana López',
      email: 'Ana@Dyra.com',
      roleId: ROLE_ID,
      branchId: BRANCH_ID,
    };

    it('ACCESS_REQUEST no revela al solicitante si el correo ya tiene cuenta', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing' });

      const parsed = await service.parse('ACCESS_REQUEST', accessForm, context);

      expect(parsed.title).toBe('Acceso: Ana López');
      expect(parsed.data).toMatchObject({ email: 'ana@dyra.com' });
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('ACCESS_REQUEST no acepta roles que administran usuarios, roles o permisos', async () => {
      prisma.role.findUnique.mockResolvedValue({
        name: 'Administrador',
        permissions: [{ action: 'users:create' }, { action: 'tickets:create' }],
      });

      await expect(
        service.parse('ACCESS_REQUEST', accessForm, context),
      ).rejects.toMatchObject({
        response: {
          message: [expect.stringContaining('solo lo asigna un administrador')],
        },
      });
    });

    it('ACCESS_REQUEST responde 400 (no 404) si el rol no existe', async () => {
      prisma.role.findUnique.mockResolvedValue(null);

      await expect(
        service.parse('ACCESS_REQUEST', accessForm, context),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('los mensajes de validación por defecto salen en español con la ruta completa', async () => {
      await expect(
        service.parse('STUDY_CREATE', { ...studyForm, name: '' }, context),
      ).rejects.toMatchObject({
        response: {
          message: expect.arrayContaining(['form.name no puede estar vacío']),
        },
      });
      await expect(
        service.parse(
          'SOFTWARE_REMOTE',
          { teamViewerId: '1', teamViewerPassword: 'abc', x: 1 },
          context,
        ),
      ).rejects.toMatchObject({
        response: { message: ['form.x no es un campo permitido'] },
      });
    });

    it('STUDY_UPDATE guarda la versión base de las listas que reemplaza', async () => {
      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });
      prisma.study.findUniqueOrThrow.mockResolvedValue({
        priceSheets: [
          { priceSheetId: SHEET_ID, price: '100', showPrice: true },
        ],
        referenceValues: [],
        panelItems: [],
      });

      const parsed = await service.parse(
        'STUDY_UPDATE',
        {
          studyId: STUDY_ID,
          studyPrices: [{ priceSheetId: SHEET_ID, price: 150 }],
          // Lo que mande el cliente se reemplaza.
          baseVersions: { studyPrices: 'forged' },
        },
        context,
      );

      const base = parsed.data.baseVersions as Record<string, string>;
      expect(Object.keys(base)).toEqual(['studyPrices']);
      expect(base.studyPrices).toMatch(/^[0-9a-f]{16}$/);
    });

    it('STUDY_UPDATE con priceChanges versiona solo los tarifarios que toca', async () => {
      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });
      const otherSheet = {
        priceSheetId: OTHER_SHEET_ID,
        price: '80',
        showPrice: true,
      };
      const study = (other: typeof otherSheet) => ({
        priceSheets: [
          { priceSheetId: SHEET_ID, price: '100', showPrice: true },
          other,
        ],
        referenceValues: [],
        panelItems: [],
      });
      const form = {
        studyId: STUDY_ID,
        priceChanges: [{ priceSheetId: SHEET_ID, price: 150 }],
      };

      prisma.study.findUniqueOrThrow.mockResolvedValue(study(otherSheet));
      const first = await service.parse('STUDY_UPDATE', form, context);
      prisma.study.findUniqueOrThrow.mockResolvedValue(
        study({ ...otherSheet, price: '95' }),
      );
      const second = await service.parse('STUDY_UPDATE', form, context);

      const base = first.data.baseVersions as Record<string, string>;
      expect(Object.keys(base)).toEqual(['priceChanges']);
      // Another sheet changing does not alter the version.
      expect(second.data.baseVersions).toEqual(base);
      expect(studies.assertPriceSheetsBelongToBranch).toHaveBeenCalledWith(
        [SHEET_ID],
        BRANCH_ID,
        expect.anything(),
      );
    });

    it('STUDY_UPDATE rechaza un tarifario que cambia y se quita a la vez', async () => {
      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });
      await expect(
        service.parse(
          'STUDY_UPDATE',
          {
            studyId: STUDY_ID,
            priceChanges: [{ priceSheetId: SHEET_ID, price: 150 }],
            removedPriceSheetIds: [SHEET_ID],
          },
          context,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    describe('REFERENCE_VALUES_UPDATE', () => {
      const glucose = {
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      };
      const referenceValues = [{ minValue: 70, maxValue: 100 }];

      beforeEach(() => {
        studies.assertUpdatable.mockResolvedValue(glucose);
        prisma.study.findUniqueOrThrow.mockResolvedValue({
          ...glucose,
          priceSheets: [],
          referenceValues: [],
          panelItems: [],
        });
      });

      it('genera el título y guarda la versión base de los valores', async () => {
        const parsed = await service.parse(
          'REFERENCE_VALUES_UPDATE',
          { studyId: STUDY_ID, referenceValues },
          context,
        );

        expect(parsed.title).toBe('Valores de referencia: GLU Glucosa');
        expect(studies.assertUpdatable).toHaveBeenCalledWith(
          STUDY_ID,
          { referenceValues: [expect.objectContaining({ minValue: 70 })] },
          actor,
          expect.anything(),
          { childrenWillBeRemoved: false },
        );
        const base = parsed.data.baseVersions as Record<string, string>;
        expect(Object.keys(base)).toEqual(['referenceValues']);
      });

      it('exige la lista de valores de referencia', async () => {
        await expect(
          service.parse(
            'REFERENCE_VALUES_UPDATE',
            { studyId: STUDY_ID },
            context,
          ),
        ).rejects.toThrow(BadRequestException);
      });

      it('no acepta otros campos del estudio', async () => {
        await expect(
          service.parse(
            'REFERENCE_VALUES_UPDATE',
            { studyId: STUDY_ID, referenceValues, units: 'g/L' },
            context,
          ),
        ).rejects.toMatchObject({
          response: { message: ['form.units no es un campo permitido'] },
        });
      });

      it('rechaza un perfil', async () => {
        studies.assertUpdatable.mockResolvedValue({
          ...glucose,
          isPanel: true,
        });
        prisma.study.findUniqueOrThrow.mockResolvedValue({
          ...glucose,
          isPanel: true,
          priceSheets: [],
          referenceValues: [],
          panelItems: [],
        });

        await expect(
          service.parse(
            'REFERENCE_VALUES_UPDATE',
            { studyId: STUDY_ID, referenceValues: [] },
            context,
          ),
        ).rejects.toThrow('un perfil no tiene valores de referencia');
      });
    });

    describe('CLIENT_CREATE', () => {
      const clientForm = {
        name: 'Clínica Sur',
        email: 'compras@clinicasur.mx',
        accountsReceivable: true,
        priceSheetId: SHEET_ID,
        contractAmount: 15000,
        startDate: '2026-01-01',
      };

      it('valida con las reglas del cliente en la sucursal del ticket', async () => {
        const parsed = await service.parse(
          'CLIENT_CREATE',
          clientForm,
          context,
        );

        expect(customers.prepareCreate).toHaveBeenCalledWith(
          expect.objectContaining({
            ...clientForm,
            branchId: BRANCH_ID,
            isActive: true,
          }),
          actor,
          expect.anything(),
        );
        expect(parsed.title).toBe('Alta de cliente: Clínica Sur');
      });

      it('propaga el rechazo del cliente (p. ej. CxC y liquida a la vez)', async () => {
        customers.prepareCreate.mockRejectedValue(
          new BadRequestException('elige solo una modalidad de pago'),
        );

        await expect(
          service.parse(
            'CLIENT_CREATE',
            { ...clientForm, liquidate: true },
            context,
          ),
        ).rejects.toThrow('elige solo una modalidad de pago');
      });

      it('rechaza el correo inválido y los campos que no declara', async () => {
        await expect(
          service.parse(
            'CLIENT_CREATE',
            { ...clientForm, email: 'no', branchId: BRANCH_ID },
            context,
          ),
        ).rejects.toThrow(BadRequestException);
        expect(customers.prepareCreate).not.toHaveBeenCalled();
      });

      it('la versión 1 (receivable/payInCash) se migra a la 2', () => {
        expect(TICKET_FORM_DEFINITIONS.CLIENT_CREATE.version).toBe(2);
        expect(
          service.upgrade('CLIENT_CREATE', 1, {
            name: 'Clínica Sur',
            email: 'compras@clinicasur.mx',
            receivable: true,
            payInCash: false,
            priceSheetId: SHEET_ID,
          }),
        ).toEqual({
          name: 'Clínica Sur',
          email: 'compras@clinicasur.mx',
          accountsReceivable: true,
          liquidate: false,
          priceSheetId: SHEET_ID,
        });
      });
    });

    describe('CLIENT_UPDATE', () => {
      it('exige al menos un cambio', async () => {
        await expect(
          service.parse('CLIENT_UPDATE', { customerId: CUSTOMER_ID }, context),
        ).rejects.toThrow('al menos un dato');
      });

      it('rechaza un cliente de otra sucursal', async () => {
        customers.prepareUpdate.mockResolvedValue({
          current: storedCustomer({ branchId: 'otra' }),
        });

        await expect(
          service.parse(
            'CLIENT_UPDATE',
            { customerId: CUSTOMER_ID, name: 'Nuevo' },
            context,
          ),
        ).rejects.toThrow('form.customerId');
      });

      it('valida solo los campos enviados y titula con el nombre actual', async () => {
        const parsed = await service.parse(
          'CLIENT_UPDATE',
          { customerId: CUSTOMER_ID, liquidate: false, priceSheetId: null },
          context,
        );

        expect(customers.prepareUpdate).toHaveBeenCalledWith(
          CUSTOMER_ID,
          { liquidate: false, priceSheetId: null },
          actor,
          expect.anything(),
        );
        expect(parsed.title).toBe('Actualización de cliente: Clínica Sur');
      });
    });
  });

  describe('apply', () => {
    // Al aprobar, quien actúa es TI.
    const context = { branchId: BRANCH_ID, actor, phase: 'apply' as const };
    it('los formularios informativos no tienen acción', async () => {
      await expect(
        service.apply(
          'SOFTWARE_REMOTE',
          { teamViewerId: '1', teamViewerPassword: 'abc' },
          {},
          context,
          tx,
        ),
      ).rejects.toThrow('informativo');
    });

    it('CLIENT_CREATE crea el cliente activo en la sucursal del ticket dentro de la transacción', async () => {
      const result = await service.apply(
        'CLIENT_CREATE',
        {
          name: 'Clínica Sur',
          email: 'compras@clinicasur.mx',
          accountsReceivable: true,
          liquidate: false,
        },
        {},
        context,
        tx,
      );

      expect(customers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Clínica Sur',
          accountsReceivable: true,
          liquidate: false,
          branchId: BRANCH_ID,
          isActive: true,
        }),
        actor,
        tx,
      );
      expect(result).toEqual({
        result: { customerId: CUSTOMER_ID, name: 'Clínica Sur' },
        summary: 'dio de alta el cliente "Clínica Sur"',
      });
    });

    it('CLIENT_CREATE no acepta datos de TI', async () => {
      await expect(
        service.apply(
          'CLIENT_CREATE',
          { name: 'Clínica Sur', email: 'compras@clinicasur.mx' },
          { code: 'X' },
          context,
          tx,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(customers.create).not.toHaveBeenCalled();
    });

    it('CLIENT_UPDATE aplica los cambios y guarda el antes/después (modalidad en par)', async () => {
      customers.update.mockResolvedValue({
        ...storedCustomer({ accountsReceivable: true, liquidate: false }),
        contractAmount: 900,
      });

      const result = await service.apply(
        'CLIENT_UPDATE',
        {
          customerId: CUSTOMER_ID,
          accountsReceivable: true,
          contractAmount: 900,
        },
        {},
        context,
        tx,
      );

      expect(customers.update).toHaveBeenCalledWith(
        CUSTOMER_ID,
        { accountsReceivable: true, contractAmount: 900 },
        actor,
        tx,
      );
      expect(result.result).toEqual({
        customerId: CUSTOMER_ID,
        name: 'Clínica Sur',
        before: {
          accountsReceivable: false,
          contractAmount: null,
          liquidate: true,
        },
        after: {
          accountsReceivable: true,
          contractAmount: 900,
          liquidate: false,
        },
      });
      expect(result.summary).toBe('actualizó el cliente "Clínica Sur"');
    });

    it('STUDY_CREATE crea el perfil, sus parámetros nuevos y los enlaza en orden', async () => {
      studies.createMany.mockResolvedValue([
        { id: 'urea-id', code: 'UREA', name: 'Urea' },
      ]);
      studies.create.mockResolvedValue({
        id: 'panel-id',
        code: 'QS',
        name: 'Química sanguínea',
      });

      const applied = await service.apply(
        'STUDY_CREATE',
        panelForm,
        { code: 'qs', newStudies: [{ code: 'urea' }] },
        context,
        tx,
      );

      expect(studies.createMany).toHaveBeenCalledWith(
        [
          {
            label: 'form.panelItems[1].newStudy',
            dto: expect.objectContaining({
              name: 'Urea',
              code: 'UREA',
              isPanel: false,
              branchId: BRANCH_ID,
            }),
          },
        ],
        actor,
        tx,
      );
      expect(studies.create).toHaveBeenCalledTimes(1);
      expect(studies.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Química Sanguínea',
          code: 'QS',
          isPanel: true,
        }),
        actor,
        tx,
      );
      expect(studies.create.mock.calls[0][0]).not.toHaveProperty('panelItems');
      expect(studies.setPanelItems).toHaveBeenCalledWith(
        'panel-id',
        { items: [{ childId: CHILD_ID }, { childId: 'urea-id' }] },
        actor,
        tx,
      );
      expect(applied.result).toMatchObject({
        studyId: 'panel-id',
        createdChildren: [{ id: 'urea-id', code: 'UREA' }],
      });
    });

    it('STUDY_CREATE exige un code por cada parámetro nuevo', async () => {
      await expect(
        service.apply('STUDY_CREATE', panelForm, { code: 'QS' }, context, tx),
      ).rejects.toThrow('newStudies debe traer 1');
      expect(studies.create).not.toHaveBeenCalled();
      expect(studies.createMany).not.toHaveBeenCalled();
    });

    it('STUDY_CREATE propaga el error si falla un paso (la transacción revierte)', async () => {
      studies.create.mockRejectedValue(new ConflictException('code duplicado'));

      await expect(
        service.apply('STUDY_CREATE', studyForm, { code: 'GLU' }, context, tx),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('STUDY_UPDATE quita los hijos antes de desmarcar el perfil y guarda el antes/después', async () => {
      const current = {
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: true,
        code: 'QS',
        name: 'Química',
      };
      studies.assertUpdatable.mockResolvedValue(current);
      prisma.study.findUniqueOrThrow.mockResolvedValue({
        ...current,
        units: null,
        priceSheets: [
          { priceSheetId: SHEET_ID, price: '100', showPrice: true },
        ],
        referenceValues: [],
        panelItems: [{ childId: CHILD_ID }],
      });
      studies.update.mockResolvedValue({ ...current, isPanel: false });
      const txWithStudy = prisma as never;

      const applied = await service.apply(
        'STUDY_UPDATE',
        {
          studyId: STUDY_ID,
          isPanel: false,
          units: 'mg/dL',
          panelItems: [],
          studyPrices: [{ priceSheetId: SHEET_ID, price: 150 }],
        },
        {},
        context,
        txWithStudy,
      );

      expect(studies.assertUpdatable).toHaveBeenCalledWith(
        STUDY_ID,
        { isPanel: false, units: 'mg/dL' },
        actor,
        txWithStudy,
        { childrenWillBeRemoved: true },
      );
      const clearOrder = studies.setPanelItems.mock.invocationCallOrder[0];
      const updateOrder = studies.update.mock.invocationCallOrder[0];
      expect(clearOrder).toBeLessThan(updateOrder);
      expect(studies.setPanelItems).toHaveBeenCalledWith(
        STUDY_ID,
        { items: [] },
        actor,
        txWithStudy,
      );
      expect(studies.replacePrices).toHaveBeenCalledWith(
        STUDY_ID,
        [expect.objectContaining({ priceSheetId: SHEET_ID, price: 150 })],
        actor,
        txWithStudy,
      );
      expect(applied.result).toMatchObject({
        before: { isPanel: true, units: null, panelItems: [CHILD_ID] },
        after: { isPanel: false, units: 'mg/dL', panelItems: [] },
      });
    });

    it('STUDY_UPDATE con priceChanges cambia solo esos tarifarios', async () => {
      const current = {
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      };
      studies.assertUpdatable.mockResolvedValue(current);
      prisma.study.findUniqueOrThrow.mockResolvedValue({
        ...current,
        priceSheets: [
          { priceSheetId: SHEET_ID, price: '100', showPrice: true },
          { priceSheetId: OTHER_SHEET_ID, price: '80', showPrice: true },
        ],
        referenceValues: [],
        panelItems: [],
      });

      const applied = await service.apply(
        'STUDY_UPDATE',
        {
          studyId: STUDY_ID,
          priceChanges: [{ priceSheetId: SHEET_ID, price: 150 }],
        },
        {},
        context,
        prisma as never,
      );

      expect(studies.replacePrices).not.toHaveBeenCalled();
      expect(studies.applyPriceChanges).toHaveBeenCalledWith(
        STUDY_ID,
        [expect.objectContaining({ priceSheetId: SHEET_ID, price: 150 })],
        [],
        actor,
        prisma,
      );
      expect(applied.result).toMatchObject({
        before: {
          studyPrices: [
            { priceSheetId: SHEET_ID, price: '100', showPrice: true },
          ],
        },
        after: { priceChanges: [{ priceSheetId: SHEET_ID, price: 150 }] },
      });
      expect(
        (applied.result as { before: { studyPrices: unknown[] } }).before
          .studyPrices,
      ).toHaveLength(1);
    });

    it('REFERENCE_VALUES_UPDATE reemplaza solo los valores de referencia', async () => {
      const current = {
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      };
      studies.assertUpdatable.mockResolvedValue(current);
      prisma.study.findUniqueOrThrow.mockResolvedValue({
        ...current,
        priceSheets: [],
        referenceValues: [],
        panelItems: [],
      });
      studies.update.mockResolvedValue(current);

      const applied = await service.apply(
        'REFERENCE_VALUES_UPDATE',
        { studyId: STUDY_ID, referenceValues: [{ text: 'Negativo' }] },
        {},
        context,
        prisma as never,
      );

      expect(studies.update).toHaveBeenCalledWith(
        STUDY_ID,
        { referenceValues: [expect.objectContaining({ text: 'Negativo' })] },
        actor,
        prisma,
      );
      expect(studies.replacePrices).not.toHaveBeenCalled();
      expect(studies.setPanelItems).not.toHaveBeenCalled();
      expect(applied.summary).toBe(
        'actualizó los valores de referencia del parámetro GLU',
      );
      await expect(
        service.apply(
          'REFERENCE_VALUES_UPDATE',
          { studyId: STUDY_ID, referenceValues: [] },
          { code: 'X' },
          context,
          prisma as never,
        ),
      ).rejects.toMatchObject({
        response: { message: ['code no es un campo permitido'] },
      });
      expect(applied.result).toMatchObject({
        before: { referenceValues: [] },
        after: { referenceValues: [{ text: 'Negativo' }] },
      });
    });

    const storedAccess = {
      fullName: 'Ana López',
      email: 'ana@dyra.com',
      roleId: ROLE_ID,
      branchId: BRANCH_ID,
    };

    it('STUDY_UPDATE responde 409 si la lista cambió desde la solicitud', async () => {
      studies.assertUpdatable.mockResolvedValue({
        id: STUDY_ID,
        branchId: BRANCH_ID,
        isPanel: false,
        code: 'GLU',
        name: 'Glucosa',
      });
      prisma.study.findUniqueOrThrow.mockResolvedValue({
        priceSheets: [
          { priceSheetId: SHEET_ID, price: '120', showPrice: true },
        ],
        referenceValues: [],
        panelItems: [],
      });

      await expect(
        service.apply(
          'STUDY_UPDATE',
          {
            studyId: STUDY_ID,
            studyPrices: [{ priceSheetId: SHEET_ID, price: 150 }],
            baseVersions: { studyPrices: '0000000000000000' },
          },
          {},
          context,
          prisma as never,
        ),
      ).rejects.toThrow('El estudio cambió desde la solicitud (los precios)');
      expect(studies.replacePrices).not.toHaveBeenCalled();
    });

    it('ACCESS_REQUEST revisa el correo hasta aprobar (409 si ya existe)', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.apply(
          'ACCESS_REQUEST',
          storedAccess,
          {},
          context,
          prisma as never,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(users.create).not.toHaveBeenCalled();
    });

    it('ACCESS_REQUEST no deja asignar un rol con permisos que el aprobador no tiene', async () => {
      prisma.role.findUnique.mockResolvedValue({
        name: 'Soporte TI',
        permissions: [{ action: 'tickets:update' }],
      });

      await expect(
        service.apply(
          'ACCESS_REQUEST',
          storedAccess,
          {},
          context,
          prisma as never,
        ),
      ).rejects.toThrow('tickets:update');
      expect(users.create).not.toHaveBeenCalled();
    });

    it('ACCESS_REQUEST crea el usuario en la sucursal y avisa por correo tras confirmar', async () => {
      const applied = await service.apply(
        'ACCESS_REQUEST',
        {
          fullName: 'Ana López',
          email: 'ana@dyra.com',
          roleId: ROLE_ID,
          branchId: BRANCH_ID,
        },
        {},
        context,
        prisma as never,
      );

      expect(users.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'ana@dyra.com',
          name: 'Ana López',
          roleId: ROLE_ID,
          branchIds: [BRANCH_ID],
          password: expect.any(String),
        }),
        prisma,
      );
      expect(applied.result).toMatchObject({ emailSent: null });
      expect(mail.sendAccessGrantedEmail).not.toHaveBeenCalled();
      await expect(applied.afterCommit?.()).resolves.toEqual({
        emailSent: true,
      });
      expect(mail.sendAccessGrantedEmail).toHaveBeenCalledWith(
        'ana@dyra.com',
        'Ana López',
      );

      mail.sendAccessGrantedEmail.mockRejectedValueOnce(new Error('smtp'));
      await expect(applied.afterCommit?.()).resolves.toEqual({
        emailSent: false,
      });
    });
  });
});
