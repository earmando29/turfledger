import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type Locale = 'en' | 'es';

const LOCALE_STORAGE_KEY = 'tl_locale';

const en = {
  // Brand & common
  'app.tagline': 'Lawn care routes, client ledger & proof of work',
  'app.loading': 'Loading TurfLedger…',
  'common.done': 'Done',
  'common.edit': 'Edit',
  'common.save': 'Save',
  'common.saving': 'Saving…',
  'common.cancel': 'Cancel',
  'common.remove': 'Remove',
  'common.archive': 'Archive',
  'common.archived': 'Archived',
  'common.restore': 'Restore',
  'common.pause': 'Pause',
  'common.paused': 'Paused',
  'common.resume': 'Resume',
  'common.active': 'Active',
  'common.pleaseWait': 'Please wait…',
  'common.errorGeneric': 'Something went wrong. Please try again.',

  // Auth / Login
  'auth.setupTitle': 'Set up owner workspace',
  'auth.totpTitle': 'Two-factor verification',
  'auth.signInTitle': 'Owner Sign In',
  'auth.haveAccount': 'Have an account?',
  'auth.firstTimeSetup': 'First-time setup',
  'auth.businessName': 'Business Name',
  'auth.ownerFullName': 'Owner Full Name',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.passwordHint': 'Minimum 8 characters',
  'auth.totpInputLabel': 'Authenticator or Recovery Code',
  'auth.totpRequiredMsg': 'Enter your 6-digit authenticator code (or a recovery code) to continue.',
  'auth.backToLogin': '← Back to email & password',
  'auth.createOwnerBtn': 'Create Owner Account',
  'auth.verifySignInBtn': 'Verify & Sign In',
  'auth.signInBtn': 'Sign In',
  'auth.demoBtn': 'Explore Live Portfolio Demo',
  'auth.demoSubtext': '1-click isolated sandbox · resets automatically every night',
  'auth.footerBadge': 'Self-hosted · Argon2id + Optional TOTP 2FA · Immutable Audit Trail',

  // App Shell & Navigation
  'shell.demoBanner': 'Portfolio Demo Sandbox — isolated tenant · resets automatically daily at 03:00 UTC',
  'shell.synced': 'Synced',
  'shell.offline': 'Offline',
  'shell.security': 'Security',
  'shell.signOut': 'Sign out',
  'nav.today': 'Today',
  'nav.schedule': 'Schedule',
  'nav.clients': 'Clients',
  'nav.ledger': 'Ledger',

  // Security & Audit panel
  'sec.title': 'Account Security & 2FA',
  'sec.role': 'Role',
  'sec.totpHeading': 'Authenticator App (TOTP 2FA)',
  'sec.status': 'Status',
  'sec.enabled': 'Enabled',
  'sec.notEnabled': 'Not enabled',
  'sec.enable2fa': 'Enable 2FA',
  'sec.totpInstructions':
    'Add this secret key to Apple Passwords, 1Password, or Google Authenticator, then enter the 6-digit code below:',
  'sec.codePlaceholder': '6-digit code',
  'sec.verify': 'Verify',
  'sec.disablePlaceholder': 'Current 6-digit code to disable',
  'sec.disable': 'Disable',
  'sec.disabledMsg': 'Two-factor authentication disabled.',
  'sec.recoveryTitle': 'Save these single-use recovery codes now (shown once):',
  'sec.auditTitle': 'Immutable Audit Trail (Recent 50)',
  'sec.auditLoading': 'Loading audit trail…',
  'sec.auditEmpty': 'No audit entries recorded yet.',

  // Placeholder tabs (Milestone 3/4)
  'placeholder.badge': 'Milestone 2 Live · Clients & Properties Ready',
  'placeholder.todayTitle': "Today's Route",
  'placeholder.scheduleTitle': 'Weekly Schedule & Recurrence',
  'placeholder.ledgerTitle': 'Client Ledger & Payments',
  'placeholder.todayBody':
    'Coming in Milestone 3: drag-and-drop stop ordering, 1-tap Navigate/Call/SMS, Rain-Day Bulk Push, and instant post-cut completion.',
  'placeholder.scheduleBody':
    'Coming in Milestone 3: weekly/biweekly/custom recurrence rules with rolling-horizon job generation that preserves historical snapshots.',
  'placeholder.ledgerBody':
    'Coming in Milestone 4: Client Ledger bookkeeping with lump-sum check allocation, partial payments, void-only audit protection, and outstanding balances.',

  // Clients & Catalog
  'crm.clientsTab': 'Clients',
  'crm.catalogTab': 'Service Catalog',
  'crm.addClient': 'Client',
  'crm.addService': 'Service',
  'crm.searchPlaceholder': 'Search name, company, phone…',
  'crm.loadingClients': 'Loading clients…',
  'crm.noClientsTitle': 'No clients found',
  'crm.noClientsBody': 'Add your first landscaping client and their property address to get started.',
  'crm.dogBadge': 'DOG',
  'crm.propertySingular': 'property',
  'crm.propertyPlural': 'properties',
  'crm.allClients': 'All Clients',
  'crm.loadingProfile': 'Loading client profile…',
  'crm.prefers': 'Prefers',
  'crm.callClient': 'Call Client',
  'crm.textSms': 'Text (SMS)',
  'crm.billingPrefLabel': 'Billing preference:',
  'crm.propertiesHeading': 'Properties',
  'crm.showArchived': 'Show Archived',
  'crm.hideArchived': 'Hide Archived',
  'crm.addProperty': 'Add Property',
  'crm.allArchivedProps':
    'All properties for this client are archived. Tap "Show Archived" above to view or restore them.',
  'crm.noPropertiesYet': "No properties yet. Add this client's first house or commercial lot above.",
  'crm.dogHazardTitle': 'Dog / Hazard Warning',
  'crm.hazardTitle': 'Property Hazard',
  'crm.defaultDay': 'Default',
  'crm.flexibleDay': 'Flexible day',
  'crm.gatePrefix': 'Gate',
  'crm.navigate': 'Navigate',
  'crm.restoreProperty': 'Restore Property',
  'crm.clientAuditTitle': 'Client Audit Trail',

  // Catalog
  'catalog.subtitle':
    'Reusable add-on services (hedge trimming, leaf bagging, mulch) for 1-tap job line items.',
  'catalog.loading': 'Loading service catalog…',
  'catalog.empty': 'No add-on services yet. Tap + Service to add presets.',
  'catalog.taxable': 'Taxable',
  'catalog.nonTaxable': 'Non-taxable',

  // Client Modal
  'modal.newClient': 'New Client',
  'modal.editClient': 'Edit Client',
  'modal.fullName': 'Full Name *',
  'modal.company': 'Company / HOA (optional)',
  'modal.phone': 'Phone',
  'modal.preferredContact': 'Preferred Contact',
  'modal.contactSms': 'Text (SMS)',
  'modal.contactCall': 'Phone Call',
  'modal.contactEmail': 'Email',
  'modal.billingPreference': 'Billing Preference',
  'modal.billingStandard': 'Standard (Pay per cut)',
  'modal.primaryPropertyOptional': 'Primary Property Address (optional)',
  'modal.streetAutocomplete': 'Street Address (autocomplete)',
  'modal.saveChanges': 'Save Changes',
  'modal.createClient': 'Create Client',

  // Property Modal
  'modal.newProperty': 'Add Property',
  'modal.editProperty': 'Edit Property',
  'modal.propertyLabel': 'Property Label',
  'modal.propertyLabelPlaceholder': 'Main Residence / Rental #2',
  'modal.status': 'Status',
  'modal.streetAddress': 'Street Address *',
  'modal.unitSuite': 'Unit / Suite (optional)',
  'modal.city': 'City *',
  'modal.state': 'State *',
  'modal.zip': 'ZIP *',
  'modal.standardRate': 'Standard Cut Rate ($) *',
  'modal.defaultServiceDay': 'Default Service Day',
  'modal.flexible': 'Flexible',
  'modal.gateCode': 'Gate Code / Lock Info',
  'modal.gateCodePlaceholder': '4829# or Padlock 1104',
  'modal.dogWarningCheckbox': 'Dog Warning (shows high-contrast red alert banner on routes)',
  'modal.hazardNotes': 'Hazard / Dog Notes',
  'modal.hazardNotesPlaceholder': 'Text owner 15 min before arrival; check latch…',
  'modal.serviceNotes': 'Service / Mow Instructions',
  'modal.serviceNotesPlaceholder': 'Cut height 3.5 in, bag backyard clippings, blow patio…',
  'modal.saveProperty': 'Save Property',

  // Catalog Modal
  'modal.newService': 'New Add-On Service',
  'modal.editService': 'Edit Add-On Service',
  'modal.serviceName': 'Service Name *',
  'modal.serviceNamePlaceholder': 'Hedge & Bush Trimming',
  'modal.defaultPrice': 'Default Price ($) *',
  'modal.taxableCheckbox': 'Taxable when org sales tax rate > 0%',
  'modal.saveService': 'Save Service',
  'modal.addServiceBtn': 'Add Service',

  // Address Autocomplete
  'geo.prioritizingNearby': 'Prioritizing nearby US addresses',
  'geo.useLocation': 'Use my location for nearby suggestions',
  'geo.locating': 'Locating…',
  'geo.placeholder': 'Start typing US street address…',

  // Milestone 3: Today's Route & Weekly Schedule
  'route.todayTitle': "Today's Route",
  'route.completedCount': 'completed',
  'route.remainingCount': 'remaining',
  'route.rainPush': 'Rain Push',
  'route.oneOffJob': 'One-Off Job',
  'route.emptyDayTitle': 'No stops scheduled',
  'route.emptyDayBody': 'Add a recurring schedule in Schedule or create a one-off job for this day.',
  'route.loading': 'Loading route…',
  'route.stopPrefix': 'Stop',
  'route.completeBtn': 'Complete',
  'route.reopenBtn': 'Reopen',
  'route.skipBtn': 'Skip',
  'route.cancelBtn': 'Cancel',
  'route.rescheduleBtn': 'Move Day',
  'route.moveUp': 'Move stop up',
  'route.moveDown': 'Move stop down',
  'route.statusScheduled': 'Scheduled',
  'route.statusCompleted': 'Completed',
  'route.statusSkipped': 'Skipped',
  'route.statusCancelled': 'Cancelled',
  'route.statusRescheduled': 'Rescheduled',
  'route.rainModalTitle': 'Rain-Day Bulk Push',
  'route.rainModalDesc':
    'Moves all remaining Scheduled stops to another day while keeping completed cuts and future weekly/biweekly anchors untouched.',
  'route.moveRemainingTo': 'Move remaining stops to *',
  'route.reasonLabel': 'Reason / Note',
  'route.reasonDefault': 'Rain delay',
  'route.pushStopsBtn': 'Push Remaining Stops',
  'route.rescheduleTitle': 'Move Single Job',
  'route.newDateLabel': 'New Date *',
  'route.moveJobBtn': 'Move Job',
  'route.oneOffModalTitle': 'New One-Off Job',
  'route.selectProperty': 'Property *',
  'route.selectPropertyPlaceholder': 'Select an active property…',
  'route.serviceDate': 'Service Date *',
  'route.jobDescription': 'Service Description *',
  'route.jobDescPlaceholder': 'Spring cleanup / one-time cut',
  'route.priceDollars': 'Price ($) *',
  'route.createJobBtn': 'Add to Route',

  // Schedule & Recurring Rules
  'sched.weekTab': 'Week View',
  'sched.rulesTab': 'Recurring Rules',
  'sched.addRule': 'Schedule',
  'sched.prevWeek': 'Previous week',
  'sched.nextWeek': 'Next week',
  'sched.jumpToday': 'Today',
  'sched.stopsWord': 'stops',
  'sched.noRulesTitle': 'No recurring schedules yet',
  'sched.noRulesBody': 'Create weekly, biweekly, or custom interval rules for active properties.',
  'sched.newRuleTitle': 'New Recurring Schedule',
  'sched.editRuleTitle': 'Edit Recurring Schedule',
  'sched.cadence': 'Frequency *',
  'sched.weekly': 'Weekly',
  'sched.biweekly': 'Biweekly (every 2 weeks)',
  'sched.everyNDays': 'Every N days',
  'sched.monthly': 'Monthly',
  'sched.intervalDays': 'Every how many days *',
  'sched.serviceWeekday': 'Service Day of Week',
  'sched.startAnchorDate': 'Start / Anchor Date *',
  'sched.priceOverride': 'Custom Rate Override ($ — blank uses property rate)',
  'sched.ruleTitle': 'Service Label',
  'sched.ruleTitlePlaceholder': 'Standard Lawn Service',
  'sched.activeToggle': 'Schedule Active (generates upcoming route stops)',
  'sched.saveRule': 'Save Schedule',
  'sched.createRule': 'Create Schedule',
  'sched.inactiveBadge': 'Paused',
  'sched.pausedUntil': 'Paused until',
} as const;

export type TranslationKey = keyof typeof en;

const es: Record<TranslationKey, string> = {
  // Brand & common
  'app.tagline': 'Rutas de jardinería, cobros de clientes y comprobantes de trabajo',
  'app.loading': 'Cargando TurfLedger…',
  'common.done': 'Listo',
  'common.edit': 'Editar',
  'common.save': 'Guardar',
  'common.saving': 'Guardando…',
  'common.cancel': 'Cancelar',
  'common.remove': 'Quitar',
  'common.archive': 'Archivar',
  'common.archived': 'Archivado',
  'common.restore': 'Restaurar',
  'common.pause': 'Pausar',
  'common.paused': 'Pausada',
  'common.resume': 'Reanudar',
  'common.active': 'Activa',
  'common.pleaseWait': 'Espera un momento…',
  'common.errorGeneric': 'Algo salió mal. Inténtalo de nuevo.',

  // Auth / Login
  'auth.setupTitle': 'Configurar cuenta del dueño',
  'auth.totpTitle': 'Verificación en dos pasos',
  'auth.signInTitle': 'Iniciar sesión',
  'auth.haveAccount': '¿Ya tienes cuenta?',
  'auth.firstTimeSetup': 'Configuración inicial',
  'auth.businessName': 'Nombre del negocio',
  'auth.ownerFullName': 'Nombre completo del dueño',
  'auth.email': 'Correo electrónico',
  'auth.password': 'Contraseña',
  'auth.passwordHint': 'Mínimo 8 caracteres',
  'auth.totpInputLabel': 'Código de autenticador o recuperación',
  'auth.totpRequiredMsg': 'Ingresa tu código de 6 dígitos (o un código de recuperación) para continuar.',
  'auth.backToLogin': '← Volver a correo y contraseña',
  'auth.createOwnerBtn': 'Crear cuenta de dueño',
  'auth.verifySignInBtn': 'Verificar e iniciar sesión',
  'auth.signInBtn': 'Iniciar sesión',
  'auth.demoBtn': 'Probar demo en vivo',
  'auth.demoSubtext': 'Entorno aislado en 1 clic · se reinicia automáticamente cada noche',
  'auth.footerBadge': 'Auto-hospedado · Argon2id + 2FA TOTP opcional · Registro inmutable',

  // App Shell & Navigation
  'shell.demoBanner': 'Demo en vivo — cuenta aislada · se reinicia diariamente a las 03:00 UTC',
  'shell.synced': 'Sincronizado',
  'shell.offline': 'Sin conexión',
  'shell.security': 'Seguridad',
  'shell.signOut': 'Cerrar sesión',
  'nav.today': 'Hoy',
  'nav.schedule': 'Agenda',
  'nav.clients': 'Clientes',
  'nav.ledger': 'Cobros',

  // Security & Audit panel
  'sec.title': 'Seguridad de cuenta y 2FA',
  'sec.role': 'Rol',
  'sec.totpHeading': 'App autenticadora (2FA TOTP)',
  'sec.status': 'Estado',
  'sec.enabled': 'Activado',
  'sec.notEnabled': 'Desactivado',
  'sec.enable2fa': 'Activar 2FA',
  'sec.totpInstructions':
    'Agrega esta clave secreta en Apple Passwords, 1Password o Google Authenticator y escribe el código de 6 dígitos:',
  'sec.codePlaceholder': 'Código de 6 dígitos',
  'sec.verify': 'Verificar',
  'sec.disablePlaceholder': 'Código actual de 6 dígitos para desactivar',
  'sec.disable': 'Desactivar',
  'sec.disabledMsg': 'Autenticación en dos pasos desactivada.',
  'sec.recoveryTitle': 'Guarda estos códigos de recuperación ahora (solo se muestran una vez):',
  'sec.auditTitle': 'Registro inmutable de auditoría (Últimos 50)',
  'sec.auditLoading': 'Cargando historial…',
  'sec.auditEmpty': 'Aún no hay registros de auditoría.',

  // Placeholder tabs (Milestone 3/4)
  'placeholder.badge': 'Hito 2 activo · Clientes y Propiedades listos',
  'placeholder.todayTitle': 'Ruta de hoy',
  'placeholder.scheduleTitle': 'Agenda semanal y recurrencia',
  'placeholder.ledgerTitle': 'Estado de cuenta y pagos',
  'placeholder.todayBody':
    'Próximo en Hito 3: orden de paradas arrastrando, Navegar/Llamar/SMS en 1 toque, mover día por lluvia y completar corte al instante.',
  'placeholder.scheduleBody':
    'Próximo en Hito 3: reglas semanales, quincenales y personalizadas con generación automática que protege el historial.',
  'placeholder.ledgerBody':
    'Próximo en Hito 4: libro de cobros con pagos en cheque por varios cortes, pagos parciales, anulación auditable y saldos pendientes.',

  // Clients & Catalog
  'crm.clientsTab': 'Clientes',
  'crm.catalogTab': 'Catálogo de servicios',
  'crm.addClient': 'Cliente',
  'crm.addService': 'Servicio',
  'crm.searchPlaceholder': 'Buscar nombre, empresa, teléfono…',
  'crm.loadingClients': 'Cargando clientes…',
  'crm.noClientsTitle': 'No se encontraron clientes',
  'crm.noClientsBody': 'Agrega tu primer cliente de jardinería y la dirección de su propiedad para comenzar.',
  'crm.dogBadge': 'PERRO',
  'crm.propertySingular': 'propiedad',
  'crm.propertyPlural': 'propiedades',
  'crm.allClients': 'Todos los clientes',
  'crm.loadingProfile': 'Cargando perfil del cliente…',
  'crm.prefers': 'Prefiere',
  'crm.callClient': 'Llamar',
  'crm.textSms': 'Mensaje (SMS)',
  'crm.billingPrefLabel': 'Forma de cobro:',
  'crm.propertiesHeading': 'Propiedades',
  'crm.showArchived': 'Ver archivadas',
  'crm.hideArchived': 'Ocultar archivadas',
  'crm.addProperty': 'Agregar propiedad',
  'crm.allArchivedProps':
    'Todas las propiedades de este cliente están archivadas. Toca "Ver archivadas" arriba para verlas o restaurarlas.',
  'crm.noPropertiesYet': 'Aún no hay propiedades. Agrega la primera casa o terreno de este cliente arriba.',
  'crm.dogHazardTitle': 'Alerta de perro / Peligro',
  'crm.hazardTitle': 'Advertencia de propiedad',
  'crm.defaultDay': 'Día habitual',
  'crm.flexibleDay': 'Día flexible',
  'crm.gatePrefix': 'Portón',
  'crm.navigate': 'Navegar',
  'crm.restoreProperty': 'Restaurar propiedad',
  'crm.clientAuditTitle': 'Historial de auditoría del cliente',

  // Catalog
  'catalog.subtitle':
    'Servicios adicionales reutilizables (poda de arbustos, embolsado de hojas, mantillo) para agregar en 1 toque.',
  'catalog.loading': 'Cargando catálogo de servicios…',
  'catalog.empty': 'Aún no hay servicios adicionales. Toca + Servicio para agregar.',
  'catalog.taxable': 'Con impuesto',
  'catalog.nonTaxable': 'Sin impuesto',

  // Client Modal
  'modal.newClient': 'Nuevo cliente',
  'modal.editClient': 'Editar cliente',
  'modal.fullName': 'Nombre completo *',
  'modal.company': 'Empresa / HOA (opcional)',
  'modal.phone': 'Teléfono',
  'modal.preferredContact': 'Contacto preferido',
  'modal.contactSms': 'Mensaje (SMS)',
  'modal.contactCall': 'Llamada',
  'modal.contactEmail': 'Correo electrónico',
  'modal.billingPreference': 'Preferencia de cobro',
  'modal.billingStandard': 'Estándar (Pago por corte)',
  'modal.primaryPropertyOptional': 'Dirección principal (opcional)',
  'modal.streetAutocomplete': 'Dirección (autocompletar)',
  'modal.saveChanges': 'Guardar cambios',
  'modal.createClient': 'Crear cliente',

  // Property Modal
  'modal.newProperty': 'Agregar propiedad',
  'modal.editProperty': 'Editar propiedad',
  'modal.propertyLabel': 'Etiqueta de propiedad',
  'modal.propertyLabelPlaceholder': 'Casa principal / Renta #2',
  'modal.status': 'Estado',
  'modal.streetAddress': 'Dirección *',
  'modal.unitSuite': 'Unidad / Depto (opcional)',
  'modal.city': 'Ciudad *',
  'modal.state': 'Estado *',
  'modal.zip': 'Código postal *',
  'modal.standardRate': 'Tarifa por corte ($) *',
  'modal.defaultServiceDay': 'Día habitual de servicio',
  'modal.flexible': 'Flexible',
  'modal.gateCode': 'Código de portón / candado',
  'modal.gateCodePlaceholder': '4829# o Candado 1104',
  'modal.dogWarningCheckbox': 'Alerta de perro (muestra aviso rojo visible en rutas)',
  'modal.hazardNotes': 'Notas de perro / peligros',
  'modal.hazardNotesPlaceholder': 'Enviar SMS 15 min antes; verificar seguro del portón…',
  'modal.serviceNotes': 'Instrucciones de corte',
  'modal.serviceNotesPlaceholder': 'Cortar a 3.5", embolsar patio trasero, soplar terraza…',
  'modal.saveProperty': 'Guardar propiedad',

  // Catalog Modal
  'modal.newService': 'Nuevo servicio adicional',
  'modal.editService': 'Editar servicio adicional',
  'modal.serviceName': 'Nombre del servicio *',
  'modal.serviceNamePlaceholder': 'Poda de arbustos y setos',
  'modal.defaultPrice': 'Precio predeterminado ($) *',
  'modal.taxableCheckbox': 'Aplica impuesto si la tasa del negocio es > 0%',
  'modal.saveService': 'Guardar servicio',
  'modal.addServiceBtn': 'Agregar servicio',

  // Address Autocomplete
  'geo.prioritizingNearby': 'Priorizando direcciones cercanas en EE. UU.',
  'geo.useLocation': 'Usar mi ubicación para sugerencias cercanas',
  'geo.locating': 'Ubicando…',
  'geo.placeholder': 'Escribe la dirección en EE. UU.…',

  // Milestone 3: Today's Route & Weekly Schedule
  'route.todayTitle': 'Ruta de hoy',
  'route.completedCount': 'completadas',
  'route.remainingCount': 'pendientes',
  'route.rainPush': 'Mover por lluvia',
  'route.oneOffJob': 'Trabajo único',
  'route.emptyDayTitle': 'Sin paradas programadas',
  'route.emptyDayBody': 'Crea una regla recurrente en Agenda o agrega un trabajo único para este día.',
  'route.loading': 'Cargando ruta…',
  'route.stopPrefix': 'Parada',
  'route.completeBtn': 'Completar',
  'route.reopenBtn': 'Reabrir',
  'route.skipBtn': 'Omitir',
  'route.cancelBtn': 'Cancelar',
  'route.rescheduleBtn': 'Mover día',
  'route.moveUp': 'Subir parada',
  'route.moveDown': 'Bajar parada',
  'route.statusScheduled': 'Programado',
  'route.statusCompleted': 'Completado',
  'route.statusSkipped': 'Omitido',
  'route.statusCancelled': 'Cancelado',
  'route.statusRescheduled': 'Reprogramado',
  'route.rainModalTitle': 'Mover ruta por lluvia',
  'route.rainModalDesc':
    'Mueve todas las paradas programadas pendientes a otro día sin alterar los cortes ya completados ni la recurrencia semanal/quincenal.',
  'route.moveRemainingTo': 'Mover paradas pendientes al *',
  'route.reasonLabel': 'Motivo / Nota',
  'route.reasonDefault': 'Retraso por lluvia',
  'route.pushStopsBtn': 'Mover paradas pendientes',
  'route.rescheduleTitle': 'Mover trabajo a otro día',
  'route.newDateLabel': 'Nueva fecha *',
  'route.moveJobBtn': 'Mover trabajo',
  'route.oneOffModalTitle': 'Nuevo trabajo único',
  'route.selectProperty': 'Propiedad *',
  'route.selectPropertyPlaceholder': 'Selecciona una propiedad activa…',
  'route.serviceDate': 'Fecha del servicio *',
  'route.jobDescription': 'Descripción del servicio *',
  'route.jobDescPlaceholder': 'Limpieza de primavera / corte único',
  'route.priceDollars': 'Precio ($) *',
  'route.createJobBtn': 'Agregar a la ruta',

  // Schedule & Recurring Rules
  'sched.weekTab': 'Vista semanal',
  'sched.rulesTab': 'Reglas recurrentes',
  'sched.addRule': 'Regla',
  'sched.prevWeek': 'Semana anterior',
  'sched.nextWeek': 'Siguiente semana',
  'sched.jumpToday': 'Hoy',
  'sched.stopsWord': 'paradas',
  'sched.noRulesTitle': 'Aún no hay reglas recurrentes',
  'sched.noRulesBody': 'Crea reglas semanales, quincenales o personalizadas para propiedades activas.',
  'sched.newRuleTitle': 'Nueva regla recurrente',
  'sched.editRuleTitle': 'Editar regla recurrente',
  'sched.cadence': 'Frecuencia *',
  'sched.weekly': 'Semanal',
  'sched.biweekly': 'Quincenal (cada 2 semanas)',
  'sched.everyNDays': 'Cada N días',
  'sched.monthly': 'Mensual',
  'sched.intervalDays': 'Cada cuántos días *',
  'sched.serviceWeekday': 'Día de la semana',
  'sched.startAnchorDate': 'Fecha de inicio / ancla *',
  'sched.priceOverride': 'Tarifa personalizada ($ — vacío usa tarifa de propiedad)',
  'sched.ruleTitle': 'Etiqueta del servicio',
  'sched.ruleTitlePlaceholder': 'Corte estándar de césped',
  'sched.activeToggle': 'Regla activa (genera próximas paradas automáticamente)',
  'sched.saveRule': 'Guardar regla',
  'sched.createRule': 'Crear regla',
  'sched.inactiveBadge': 'Pausada',
  'sched.pausedUntil': 'Pausada hasta',
};

const dictionaries: Record<Locale, Record<TranslationKey, string>> = { en, es };

export const BILLING_PRESET_LABELS_ES: Record<string, string> = {
  'Pays cash on service day': 'Paga en efectivo el día del corte',
  'Leaves cash envelope at door': 'Deja sobre con efectivo en la puerta',
  'Pays by check per cut': 'Paga con cheque por cada corte',
  'Pays by check monthly / multi-cut': 'Paga con cheque mensual / varios cortes',
  'Pays via Zelle after service': 'Paga por Zelle después del servicio',
  'Pays via Venmo after service': 'Paga por Venmo después del servicio',
  'Pays by card / invoice': 'Paga con tarjeta / factura',
  'Net 15 — commercial / HOA billing': 'Neto 15 días — comercial / HOA',
  'Net 30 — commercial / HOA billing': 'Neto 30 días — comercial / HOA',
};

export const WEEKDAYS_BY_LOCALE: Record<Locale, readonly string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
};

interface I18nContextValue {
  locale: Locale;
  setLocale: (loc: Locale) => void;
  t: (key: TranslationKey) => string;
  formatBillingNote: (canonical: string) => string;
  weekdays: readonly string[];
}

const I18nContext = createContext<I18nContextValue | null>(null);

function detectInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'en' || saved === 'es') return saved;
  } catch {
    // Ignore storage errors
  }
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('es')) {
    return 'es';
  }
  return 'en';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const t = (key: TranslationKey) => dictionaries[locale][key];

  const formatBillingNote = (canonical: string) => {
    if (locale === 'es' && BILLING_PRESET_LABELS_ES[canonical]) {
      return BILLING_PRESET_LABELS_ES[canonical];
    }
    return canonical;
  };

  return (
    <I18nContext.Provider
      value={{
        locale,
        setLocale,
        t,
        formatBillingNote,
        weekdays: WEEKDAYS_BY_LOCALE[locale],
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}

export function LanguageToggle() {
  const { locale, setLocale } = useI18n();
  return (
    <div
      className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-bold"
      role="group"
      aria-label="Language"
    >
      <button
        type="button"
        onClick={() => setLocale('en')}
        className={`h-8 px-2.5 rounded-lg transition ${
          locale === 'en'
            ? 'bg-[#14532d] text-white shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLocale('es')}
        className={`h-8 px-2.5 rounded-lg transition ${
          locale === 'es'
            ? 'bg-[#14532d] text-white shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        ES
      </button>
    </div>
  );
}
