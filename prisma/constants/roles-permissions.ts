export const PERMISSIONS = [
  {
    action: 'attendance:check',
    description:
      'Registrar entradas y salidas propias, ver su historial y hacer solicitudes (correcciones, justificaciones, permisos)',
  },
  {
    action: 'attendance:read',
    description: 'Ver la asistencia de los usuarios de sus sucursales',
  },
  {
    action: 'attendance:update',
    description: 'Ajustar, aprobar y registrar checadas manuales',
  },
  { action: 'attendance:export', description: 'Exportar asistencia a Excel' },
  {
    action: 'attendance:configure',
    description:
      'Configurar zonas, políticas de evidencia, modalidades, turnos y feriados',
  },
  {
    action: 'attendance:approve',
    description:
      'Aprobar o rechazar solicitudes de asistencia de los usuarios de sus sucursales',
  },

  { action: 'authors:create', description: 'Crear autores' },
  { action: 'authors:read', description: 'Leer autores' },
  { action: 'authors:update', description: 'Actualizar autores' },
  { action: 'authors:delete', description: 'Eliminar autores' },

  { action: 'banners:create', description: 'Crear banners' },
  { action: 'banners:read', description: 'Leer banners' },
  { action: 'banners:update', description: 'Actualizar banners' },
  { action: 'banners:delete', description: 'Eliminar banners' },

  { action: 'branches:create', description: 'Crear sucursales' },
  { action: 'branches:read', description: 'Leer sucursales' },
  { action: 'branches:update', description: 'Actualizar sucursales' },
  { action: 'branches:delete', description: 'Eliminar sucursales' },

  { action: 'customers:create', description: 'Crear clientes' },
  { action: 'customers:read', description: 'Leer clientes' },
  { action: 'customers:update', description: 'Actualizar clientes' },
  { action: 'customers:delete', description: 'Eliminar clientes' },

  { action: 'departments:create', description: 'Crear departamentos' },
  { action: 'departments:read', description: 'Leer departamentos' },
  {
    action: 'departments:update',
    description: 'Editar, activar y desactivar departamentos',
  },

  {
    action: 'org-chart:read',
    description: 'Ver el organigrama de sus sucursales',
  },
  {
    action: 'org-chart:update',
    description:
      'Asignar departamento, puesto y jefe directo (el jefe directo revisa las solicitudes de su equipo)',
  },

  {
    action: 'device-catalog:create',
    description: 'Crear modelos de catálogo de equipos',
  },
  { action: 'device-catalog:read', description: 'Leer catálogo de equipos' },
  {
    action: 'device-catalog:update',
    description: 'Actualizar catálogo de equipos',
  },
  {
    action: 'device-catalog:delete',
    description: 'Eliminar catálogo de equipos',
  },

  {
    action: 'devices:create',
    description: 'Crear equipos (alta de inventario)',
  },
  { action: 'devices:read', description: 'Leer equipos de inventario' },
  {
    action: 'devices:update',
    description:
      'Actualizar equipos de inventario (incluye asignación y retiro)',
  },
  { action: 'devices:delete', description: 'Eliminar equipos de inventario' },

  { action: 'employees:create', description: 'Crear empleados' },
  { action: 'employees:read', description: 'Leer empleados' },
  { action: 'employees:update', description: 'Actualizar empleados' },
  { action: 'employees:delete', description: 'Eliminar empleados' },

  { action: 'locations:create', description: 'Crear ubicaciones' },
  { action: 'locations:read', description: 'Leer ubicaciones' },
  { action: 'locations:update', description: 'Actualizar ubicaciones' },
  { action: 'locations:delete', description: 'Eliminar ubicaciones' },

  { action: 'posts:create', description: 'Crear publicaciones' },
  { action: 'posts:read', description: 'Leer publicaciones' },
  { action: 'posts:update', description: 'Actualizar publicaciones' },
  { action: 'posts:delete', description: 'Eliminar publicaciones' },

  { action: 'price-sheets:create', description: 'Crear listas de precios' },
  { action: 'price-sheets:read', description: 'Leer listas de precios' },
  {
    action: 'price-sheets:update',
    description: 'Actualizar listas de precios',
  },
  { action: 'price-sheets:delete', description: 'Eliminar listas de precios' },

  { action: 'quotations:create', description: 'Crear cotizaciones' },
  { action: 'quotations:read', description: 'Leer cotizaciones' },
  { action: 'quotations:update', description: 'Actualizar cotizaciones' },
  { action: 'quotations:delete', description: 'Eliminar cotizaciones' },

  { action: 'safeguards:create', description: 'Crear resguardos de equipo' },
  { action: 'safeguards:read', description: 'Leer resguardos de equipo' },
  {
    action: 'safeguards:update',
    description: 'Firmar resguardos y actualizar su documento firmado',
  },
  { action: 'safeguards:delete', description: 'Eliminar resguardos de equipo' },

  {
    action: 'contact-messages:read',
    description:
      'Ver los mensajes del formulario de contacto del sitio (datos de pacientes) de sus sucursales',
  },
  {
    action: 'contact-messages:update',
    description:
      'Dar seguimiento a los mensajes de contacto (estatus y notas) y recibir el aviso por correo de cada mensaje nuevo',
  },

  { action: 'reviews:create', description: 'Crear reseñas' },
  { action: 'reviews:read', description: 'Leer reseñas' },
  { action: 'reviews:update', description: 'Actualizar reseñas' },
  { action: 'reviews:delete', description: 'Eliminar reseñas' },

  { action: 'services:create', description: 'Crear servicios' },
  { action: 'services:read', description: 'Leer servicios' },
  { action: 'services:update', description: 'Actualizar servicios' },
  { action: 'services:delete', description: 'Eliminar servicios' },

  { action: 'states:create', description: 'Crear estados' },
  { action: 'states:read', description: 'Leer estados' },
  { action: 'states:update', description: 'Actualizar estados' },
  { action: 'states:delete', description: 'Eliminar estados' },

  { action: 'studies:create', description: 'Crear estudios' },
  { action: 'studies:read', description: 'Leer estudios' },
  { action: 'studies:update', description: 'Actualizar estudios' },
  { action: 'studies:delete', description: 'Eliminar estudios' },

  {
    action: 'study-sections:create',
    description: 'Crear secciones de estudio',
  },
  { action: 'study-sections:read', description: 'Leer secciones de estudio' },
  {
    action: 'study-sections:update',
    description: 'Actualizar secciones de estudio',
  },
  {
    action: 'study-sections:delete',
    description: 'Eliminar secciones de estudio',
  },
  { action: 'sample-types:create', description: 'Crear tipos de muestra' },
  { action: 'sample-types:read', description: 'Leer tipos de muestra' },
  { action: 'sample-types:update', description: 'Actualizar tipos de muestra' },
  { action: 'sample-types:delete', description: 'Eliminar tipos de muestra' },
  {
    action: 'study-techniques:create',
    description: 'Crear técnicas de estudio',
  },
  { action: 'study-techniques:read', description: 'Leer técnicas de estudio' },
  {
    action: 'study-techniques:update',
    description: 'Actualizar técnicas de estudio',
  },
  {
    action: 'study-techniques:delete',
    description: 'Eliminar técnicas de estudio',
  },
  {
    action: 'study-providers:create',
    description: 'Crear maquiladores (laboratorios externos)',
  },
  { action: 'study-providers:read', description: 'Leer maquiladores' },
  {
    action: 'study-providers:update',
    description: 'Actualizar maquiladores',
  },
  { action: 'study-providers:delete', description: 'Eliminar maquiladores' },

  {
    action: 'tickets:create',
    description:
      'Levantar tickets de soporte de TI y ver el histórico de los tickets propios',
  },
  {
    action: 'tickets:update',
    description:
      'Cambiar estado/prioridad, asignar tickets y unirse a la sala de tiempo real de TI',
  },

  {
    action: 'transfers:create',
    description: 'Crear solicitudes de transferencia de equipos',
  },
  { action: 'transfers:read', description: 'Leer transferencias de equipos' },
  {
    action: 'transfers:update',
    description: 'Iniciar, recibir, cancelar o rechazar transferencias',
  },

  {
    action: 'vehicle-catalog:create',
    description: 'Crear modelos de catálogo de vehículos',
  },
  { action: 'vehicle-catalog:read', description: 'Leer catálogo de vehículos' },
  {
    action: 'vehicle-catalog:update',
    description: 'Actualizar catálogo de vehículos',
  },
  {
    action: 'vehicle-catalog:delete',
    description: 'Eliminar catálogo de vehículos',
  },

  {
    action: 'vehicles:create',
    description: 'Crear vehículos (alta de inventario)',
  },
  { action: 'vehicles:read', description: 'Leer vehículos de inventario' },
  {
    action: 'vehicles:update',
    description:
      'Actualizar vehículos de inventario (incluye asignación y retiro)',
  },
  {
    action: 'vehicles:delete',
    description: 'Eliminar vehículos de inventario',
  },

  {
    action: 'vehicle-transfers:create',
    description: 'Crear solicitudes de transferencia de vehículos',
  },
  {
    action: 'vehicle-transfers:read',
    description: 'Leer transferencias de vehículos',
  },
  {
    action: 'vehicle-transfers:update',
    description:
      'Iniciar, recibir, cancelar o rechazar transferencias de vehículos',
  },

  {
    action: 'vehicle-safeguards:create',
    description: 'Crear resguardos de vehículo',
  },
  {
    action: 'vehicle-safeguards:read',
    description: 'Leer resguardos de vehículo',
  },
  {
    action: 'vehicle-safeguards:update',
    description:
      'Firmar resguardos de vehículo y actualizar su documento firmado',
  },
  {
    action: 'vehicle-safeguards:delete',
    description: 'Eliminar resguardos de vehículo',
  },

  { action: 'users:create', description: 'Crear usuarios' },
  { action: 'users:read', description: 'Leer usuarios' },
  { action: 'users:update', description: 'Actualizar usuarios' },
  { action: 'users:delete', description: 'Eliminar usuarios' },

  { action: 'roles:create', description: 'Crear roles' },
  { action: 'roles:read', description: 'Leer roles' },
  { action: 'roles:update', description: 'Actualizar roles' },
  { action: 'roles:delete', description: 'Eliminar roles' },

  { action: 'permissions:create', description: 'Crear permisos' },
  { action: 'permissions:read', description: 'Leer permisos' },
  { action: 'permissions:update', description: 'Actualizar permisos' },
  { action: 'permissions:delete', description: 'Eliminar permisos' },
];

// contact-messages: patients' personal data, only for roles granted explicitly.
// attendance: staff locations; Usuario only gets attendance:check (own punches).
const USUARIO_EXCLUDED_MODULES = [
  'users',
  'roles',
  'permissions',
  'contact-messages',
  'attendance',
];

const USUARIO_PERMISSIONS = [
  ...PERMISSIONS.filter(
    (p) =>
      p.action.endsWith(':read') &&
      !USUARIO_EXCLUDED_MODULES.some((module) =>
        p.action.startsWith(`${module}:`),
      ),
  ).map((p) => p.action),
  'tickets:create',
  'attendance:check',
];

export const ROLES = [
  {
    name: 'Administrador',
    description:
      'Acceso total: crear, leer, actualizar y eliminar en todos los módulos',
    permissions: PERMISSIONS.map((p) => p.action),
  },
  {
    name: 'Usuario',
    description:
      'Acceso de solo lectura en todos los módulos (excepto usuarios, roles y permisos), más poder levantar tickets de soporte de TI y ver su propio histórico',
    permissions: USUARIO_PERMISSIONS,
  },
  {
    name: 'Soporte TI',
    description:
      'Acceso de solo lectura en todos los módulos (excepto usuarios, roles y permisos), más la gestión de tickets de soporte de TI: ' +
      'crear tickets, ver todos los tickets de sus sucursales, cambiar estado/prioridad, asignar tickets y unirse a la sala de tiempo real de TI',
    permissions: [...USUARIO_PERMISSIONS, 'tickets:update'],
  },
  {
    // Staff without office tasks: Usuario can read almost the whole panel.
    name: 'Colaborador',
    description:
      'Acceso mínimo: checar asistencia, hacer solicitudes y levantar tickets de soporte de TI',
    permissions: ['attendance:check', 'tickets:create'],
  },
];
