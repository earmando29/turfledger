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
  'auth.serverOfflineTitle': 'Server unreachable',
  'auth.serverOfflineBody':
    'Unable to reach the TurfLedger server right now. Check your connection or contact Armando.',
  'auth.retryConnection': 'Retry connection',
  'auth.forgotPasswordHint': 'Forgot your password? Contact Armando to reset your account.',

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
  'nav.gallery': 'Gallery',
  'shell.pendingSync': 'Pending sync',
  'shell.syncNow': 'Sync now',
  'shell.syncing': 'Syncing…',
  'shell.savedOfflineNotice': 'Saved offline — will sync automatically when signal returns.',
  'shell.updateAvailable': 'Update available',
  'shell.refreshApp': 'Refresh',

  // Optional Photo Proof & Portfolio Gallery
  'media.photosBtn': 'Photos',
  'media.proofBtn': 'Proof',
  'media.jobPhotosTitle': 'Job Photos (Optional)',
  'media.paymentProofTitle': 'Payment Proof (Optional)',
  'media.optionalPrivacyNote':
    'Photos are completely optional. GPS/camera EXIF tags are stripped automatically for privacy.',
  'media.categoryLabel': 'Photo Type',
  'media.catAfter': 'After',
  'media.catBefore': 'Before',
  'media.catDamage': 'Damage / Issue',
  'media.catPaymentProof': 'Payment Proof',
  'media.captionPlaceholder': 'Optional note (e.g. Front yard stripes, check #1042)…',
  'media.featureInPortfolio': 'Feature this before/after photo in Portfolio Gallery',
  'media.takePhotoBtn': 'Take Photo',
  'media.chooseLibraryBtn': 'Photo Library',
  'media.uploading': 'Saving…',
  'media.savePhotoBtn': 'Save Photo',
  'media.changePhotoBtn': 'Choose Different',
  'media.previewReady': 'Photo ready — pick a type and tap Save Photo',
  'media.savedBeforePrompt': 'Saved Before photo! Switched to After so you can add the next photo, or tap Done.',
  'media.savedAfterPrompt': 'Saved After photo! Add a Before/other photo below, or tap Done.',
  'media.savedGenericPrompt': 'Photo saved! Add another photo below, or tap Done.',
  'media.stepPickPhoto': '1. Pick or take a photo',
  'media.stepTagAndSave': '2. Tag & Save photo',
  'media.attachedHeading': 'Saved Photos',
  'media.noPhotosYet': 'No photos attached yet — completely optional.',
  'media.togglePortfolio': 'Toggle Portfolio Gallery',
  'portfolio.title': 'Photo Gallery',
  'portfolio.subtitle': 'Before & After yard photos grouped by day, residence, and job — payment & damage photos stay private.',
  'portfolio.privacyBadge': 'EXIF stripped',
  'portfolio.filterAll': 'All',
  'portfolio.scopeAll': 'All Yard Photos',
  'portfolio.scopeFeatured': 'Featured Only',
  'portfolio.searchPlaceholder': 'Search name, phone, address, residence, or note…',
  'portfolio.jobTypeAll': 'All Jobs',
  'portfolio.timeAll': 'All Time',
  'portfolio.time7d': 'Last 7 Days',
  'portfolio.time30d': 'Last 30 Days',
  'portfolio.timeMonth': 'This Month',
  'portfolio.timeCustom': 'Custom Dates',
  'portfolio.fromDate': 'From',
  'portfolio.toDate': 'To',
  'route.paidReopenHint': 'Paid — void payment in Ledger first to reopen.',
  'route.openInLedgerBtn': 'Open in Ledger →',
  'portfolio.editPhotoTitle': 'Edit Photo',
  'portfolio.savedChanges': 'Photo updated.',
  'portfolio.emptyTitle': 'No yard photos found',
  'portfolio.emptyBody':
    'Tap Photos on any house stop to add Before or After pictures — they appear here grouped by day, house, and job.',
  'portfolio.yardWorkFallback': 'Lawn Care Showcase',
  'portfolio.unfeatureBtn': 'Remove from featured',
  'portfolio.featureBtn': 'Star as featured',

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
  'sec.changePassHeading': 'Change Password',
  'sec.currentPassword': 'Current password',
  'sec.newPassword': 'New password (min 8 chars)',
  'sec.updatePasswordBtn': 'Update Password',
  'sec.passwordUpdatedMsg': 'Password updated successfully.',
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

  // Milestone 4: Quick Paid, Near Me, Rain Undo, Auto-Schedule, CSV Resolution, Ledger & Backup
  'route.paidBtn': 'Paid',
  'route.paidBadge': 'Paid',
  'route.partialBadge': 'Partial',
  'route.unpaidBadge': 'Unpaid',
  'route.nearMeBtn': 'Near Me',
  'route.locatingNearest': 'Finding…',
  'route.nearestBanner': 'Closest stop pulled to top',
  'route.resetOrder': 'Reset order',
  'route.noCoordsHint': 'Could not match GPS coordinates for today’s addresses yet. Verify the street addresses in Clients.',
  'route.locationDeniedHint': 'Allow location access in your browser so TurfLedger can find your closest stop.',
  'route.housesAffected': 'houses affected',
  'route.viewAffectedHouses': 'View affected houses',
  'route.hideAffectedHouses': 'Hide affected houses',
  'route.undoRainPushBanner': 'Recent rain push',
  'route.undoRainPushBtn': 'Undo Rain Push',
  'route.undoRainModalTitle': 'Undo Rain Push',
  'route.undoRainWarning': 'You will revert all the houses you moved back to their original day.',
  'route.confirmUndoRainBtn': 'Revert Moved Houses',
  'route.quickPayTitle': 'Mark Paid',
  'route.markCompletedToo': 'Also mark cut as Completed',
  'route.addOnsBtn': 'Add-Ons',
  'route.addOnsModalTitle': 'Job Line Items & Add-Ons',
  'route.shareReceiptBtn': 'Share Receipt',
  'route.receiptCopied': 'Receipt copied!',

  // Auto-Schedule on Client/Property Create
  'crm.autoScheduleToggle': 'Automatically add to recurring schedule',
  'crm.importCsvBtn': 'Import CSV',
  'crm.needsResolutionBtn': 'Needs Resolution',
  'crm.csvModalTitle': 'Bulk Import Clients & Properties (CSV)',
  'crm.csvModalDesc':
    'Upload a CSV spreadsheet. Clean rows import right away; rows with missing or unverified addresses go to the Resolution Queue.',
  'crm.downloadTemplate': 'Download Sample CSV Template',
  'crm.chooseCsvFile': 'Choose CSV File',
  'crm.skipGeocodeCheck': 'Skip US Census address verification (import without lat/lng check)',
  'crm.runImportBtn': 'Import CSV',
  'crm.importResultSummary': 'Import complete',
  'crm.resolutionTitle': 'Import Resolution Queue',
  'crm.resolutionEmpty': 'All imported rows are resolved!',
  'crm.fixAndImport': 'Fix & Import',
  'crm.dismissRow': 'Dismiss',
  'crm.resolveModalTitle': 'Fix & Import Row',

  // Ledger & Owner Dashboard
  'ledger.collectedMtd': 'Collected (Month)',
  'ledger.billedMtd': 'Billed (Month)',
  'ledger.outstandingAr': 'Outstanding Balance',
  'ledger.recordPaymentBtn': 'Record Payment',
  'ledger.clientBalancesTitle': 'Client Balances & Aging',
  'ledger.recentPaymentsTitle': 'Recent Payments',
  'ledger.creditBadge': 'Credit',
  'ledger.paidUpBadge': 'Paid up',
  'ledger.unpaidCuts': 'unpaid cuts',
  'ledger.smsReminderBtn': 'Text Reminder',
  'ledger.paymentMethod': 'Payment Method *',
  'ledger.methodCash': 'Cash',
  'ledger.methodCheck': 'Check',
  'ledger.methodZelle': 'Zelle',
  'ledger.methodVenmo': 'Venmo',
  'ledger.methodCard': 'Card',
  'ledger.methodOther': 'Other',
  'ledger.amountDollars': 'Amount ($) *',
  'ledger.referenceNumber': 'Check # / Reference ID (optional)',
  'ledger.referencePlaceholder': 'Check #1042 or Zelle ref',
  'ledger.autoAllocateFifo': 'Auto-apply oldest unpaid cuts first (FIFO)',
  'ledger.notesOptional': 'Notes (optional)',
  'ledger.savePaymentBtn': 'Record Payment',
  'ledger.voidBtn': 'Void',
  'ledger.voidedBadge': 'Voided',
  'ledger.voidModalTitle': 'Void Payment (Immutable Audit)',
  'ledger.voidModalDesc': 'Payments are never deleted. Enter a reason to void this payment and reopen its job balance.',
  'ledger.voidReasonLabel': 'Reason for voiding *',
  'ledger.voidReasonPlaceholder': 'Typo in amount / bounced check…',
  'ledger.confirmVoidBtn': 'Void Payment',
  'ledger.backToLedger': 'All Balances',
  'ledger.billedHistory': 'Billed Cuts',
  'ledger.paymentHistory': 'Payments',
  'ledger.noPaymentsYet': 'No payments recorded yet.',
  'ledger.paidForLabel': 'Paid for',
  'ledger.appliedToCredit': 'Account credit',

  // Per-Org Backup & Restore
  'backup.title': 'Organization Data Backup & Restore',
  'backup.desc':
    'Export a versioned JSON bundle of all clients, properties, schedules, jobs, and payments for this organization (excludes passwords & sessions).',
  'backup.exportBtn': 'Download Backup (.json)',
  'backup.importBtn': 'Restore from Backup (.json)',
  'backup.restoredMsg': 'Backup restored cleanly.',

  // Job Type Distinction & One-Off Presets
  'jobType.lawnCare': 'Lawn Care',
  'jobType.oneOff': 'One-Off Job',
  'jobType.extraSingular': 'Extra',
  'jobType.extraPlural': 'Extras',
  'oneOff.selectTypeLabel': 'Job Type / Service *',
  'oneOff.otherOption': 'Other (Custom description)',
  'oneOff.customLabel': 'Custom Service Description *',
  'oneOff.presetOneTimeMow': 'One-Time Mow & Trim',
  'oneOff.presetLeafCleanup': 'Leaf Cleanup & Haul-Away',
  'oneOff.presetHedgeTrim': 'Hedge & Shrub Trimming',
  'oneOff.presetMulchInstall': 'Mulch Installation',
  'oneOff.presetYardCleanup': 'Spring / Fall Yard Cleanup',
  'oneOff.presetWeedBeds': 'Weed Control & Flower Beds',
  'oneOff.presetStormDebris': 'Storm Debris Removal',

  // Grouped House Stop Card
  'house.housesWord': 'houses',
  'house.houseSingular': 'house',
  'house.tasksAtHouse': 'Tasks for this visit',
  'house.completeAll': 'Complete All',
  'house.payAll': 'Pay All',
  'house.markAllCompletedToo': 'Also mark all scheduled tasks at this house Completed',
  'house.oneOffCountSingular': 'One-Off',
  'house.oneOffCountPlural': 'One-Offs',
  'house.allPaid': 'All Paid',

  // Google Calendar–style Reschedule & Shared Property Edit
  'route.editPropertyBtn': 'Edit House',
  'route.rescheduleScopeLabel': 'Apply change to',
  'route.scopeThisOnly': 'This visit only',
  'route.scopeThisOnlyHint':
    'Moves only this single stop; future recurring visits stay on their usual day.',
  'route.scopeThisAndFuture': 'This & all future visits',
  'route.scopeThisAndFutureHint':
    'Updates the recurring schedule to the new weekday & frequency. Completed and paid history stays unchanged.',
  'route.rescheduleFrequencyLabel': 'Recurring Frequency',
  'route.seriesPreviewNote':
    'Upcoming uncompleted stops will move to this new schedule; completed jobs are untouched.',
  'modal.recurringScheduleSection': 'Recurring Lawn Schedule',
  'modal.enableRecurringSchedule': 'Keep this property on a recurring schedule',
  'modal.noRecurringSchedule': 'No recurring schedule (one-off / on-demand only)',
  'modal.frequencyLabel': 'Frequency',
  'modal.scheduleConfirmTitle': 'Confirm Schedule Change',
  'modal.scheduleConfirmBody':
    'Are you sure you want to change the recurring schedule for this property? Upcoming uncompleted stops will move to the new day and frequency. Completed and paid history will not be affected.',
  'modal.scheduleConfirmBtn': 'Yes, Update Schedule',
  'modal.scheduleGoBackBtn': 'Go Back',
  'modal.loadingProperty': 'Loading property details…',

  // Past-Date Guardrail & Risk Warning
  'dateGuard.unlockPastToggle': 'Edit or log a past job date (advanced)',
  'dateGuard.pastLockedError':
    'Past dates are blocked by default. Enable "Edit or log a past job date" below only if you need to record or correct historical work.',
  'dateGuard.riskTitle': 'Past Date Risk Warning',
  'dateGuard.riskBody':
    'Using a past date can alter historical job records, affect client balances/invoices, or shift recurring billing cycles. Only continue if you are intentionally recording or correcting past work.',
  'dateGuard.riskConfirmCheckbox': 'I understand the risk — allow this past date',
  'dateGuard.rainNoPast': 'Rain push destination must be today or a future date.',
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
  'auth.serverOfflineTitle': 'Servidor sin conexión',
  'auth.serverOfflineBody':
    'No se puede conectar con el servidor de TurfLedger en este momento. Revisa tu conexión o contacta a Armando.',
  'auth.retryConnection': 'Reintentar conexión',
  'auth.forgotPasswordHint': '¿Olvidaste tu contraseña? Contacta a Armando para restablecer tu cuenta.',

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
  'nav.gallery': 'Fotos',
  'shell.pendingSync': 'Pendientes',
  'shell.syncNow': 'Sincronizar',
  'shell.syncing': 'Sincronizando…',
  'shell.savedOfflineNotice': 'Guardado sin conexión — se sincronizará automáticamente al volver la señal.',
  'shell.updateAvailable': 'Actualización disponible',
  'shell.refreshApp': 'Recargar',

  // Optional Photo Proof & Portfolio Gallery
  'media.photosBtn': 'Fotos',
  'media.proofBtn': 'Recibo',
  'media.jobPhotosTitle': 'Fotos del trabajo (Opcional)',
  'media.paymentProofTitle': 'Comprobante de pago (Opcional)',
  'media.optionalPrivacyNote':
    'Las fotos son totalmente opcionales. Los datos privados EXIF/GPS se borran automáticamente al subirlas.',
  'media.categoryLabel': 'Tipo de foto',
  'media.catAfter': 'Después',
  'media.catBefore': 'Antes',
  'media.catDamage': 'Daño / Detalle',
  'media.catPaymentProof': 'Comprobante',
  'media.captionPlaceholder': 'Nota opcional (ej. Jardín terminado, cheque #1042)…',
  'media.featureInPortfolio': 'Destacar esta foto Antes/Después en la Galería',
  'media.takePhotoBtn': 'Tomar foto',
  'media.chooseLibraryBtn': 'Galería',
  'media.uploading': 'Guardando…',
  'media.savePhotoBtn': 'Guardar foto',
  'media.changePhotoBtn': 'Cambiar foto',
  'media.previewReady': 'Foto lista — elige el tipo y toca Guardar foto',
  'media.savedBeforePrompt': '¡Foto de Antes guardada! Cambiado a Después para agregar la siguiente foto, o toca Listo.',
  'media.savedAfterPrompt': '¡Foto de Después guardada! Agrega una de Antes u otra foto, o toca Listo.',
  'media.savedGenericPrompt': '¡Foto guardada! Agrega otra foto abajo o toca Listo.',
  'media.stepPickPhoto': '1. Elige o toma una foto',
  'media.stepTagAndSave': '2. Etiqueta y guarda la foto',
  'media.attachedHeading': 'Fotos guardadas',
  'media.noPhotosYet': 'Sin fotos adjuntas — es totalmente opcional.',
  'media.togglePortfolio': 'Mostrar/ocultar en Galería',
  'portfolio.title': 'Galería de fotos',
  'portfolio.subtitle': 'Fotos de Antes y Después agrupadas por día, casa y trabajo — comprobantes y daños se mantienen privados.',
  'portfolio.privacyBadge': 'Sin EXIF',
  'portfolio.filterAll': 'Todas',
  'portfolio.scopeAll': 'Todas las fotos',
  'portfolio.scopeFeatured': 'Solo destacadas',
  'portfolio.searchPlaceholder': 'Buscar nombre, teléfono, dirección, casa o nota…',
  'portfolio.jobTypeAll': 'Todos los trabajos',
  'portfolio.timeAll': 'Todo el tiempo',
  'portfolio.time7d': 'Últimos 7 días',
  'portfolio.time30d': 'Últimos 30 días',
  'portfolio.timeMonth': 'Este mes',
  'portfolio.timeCustom': 'Fechas exactas',
  'portfolio.fromDate': 'Desde',
  'portfolio.toDate': 'Hasta',
  'route.paidReopenHint': 'Pagado — anula el pago en Cobros para reabrirlo.',
  'route.openInLedgerBtn': 'Abrir en Cobros →',
  'portfolio.editPhotoTitle': 'Editar foto',
  'portfolio.savedChanges': 'Foto actualizada.',
  'portfolio.emptyTitle': 'No se encontraron fotos',
  'portfolio.emptyBody':
    'Toca Fotos en cualquier casa para agregar fotos de Antes o Después — aparecerán aquí agrupadas por día, casa y trabajo.',
  'portfolio.yardWorkFallback': 'Trabajo de jardinería',
  'portfolio.unfeatureBtn': 'Quitar de destacadas',
  'portfolio.featureBtn': 'Marcar como destacada',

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
  'sec.changePassHeading': 'Cambiar contraseña',
  'sec.currentPassword': 'Contraseña actual',
  'sec.newPassword': 'Nueva contraseña (mín. 8 caracteres)',
  'sec.updatePasswordBtn': 'Actualizar contraseña',
  'sec.passwordUpdatedMsg': 'Contraseña actualizada correctamente.',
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

  // Milestone 4: Quick Paid, Near Me, Rain Undo, Auto-Schedule, CSV Resolution, Ledger & Backup
  'route.paidBtn': 'Pagado',
  'route.paidBadge': 'Pagado',
  'route.partialBadge': 'Parcial',
  'route.unpaidBadge': 'Pendiente',
  'route.nearMeBtn': 'Más cercana',
  'route.locatingNearest': 'Ubicando…',
  'route.nearestBanner': 'Casa más cercana movida arriba',
  'route.resetOrder': 'Restaurar orden',
  'route.noCoordsHint': 'No se pudieron obtener coordenadas GPS de las direcciones de hoy. Verifica las calles en Clientes.',
  'route.locationDeniedHint': 'Permite el acceso a tu ubicación en el navegador para encontrar tu parada más cercana.',
  'route.housesAffected': 'casas afectadas',
  'route.viewAffectedHouses': 'Ver casas afectadas',
  'route.hideAffectedHouses': 'Ocultar casas afectadas',
  'route.undoRainPushBanner': 'Movimiento por lluvia reciente',
  'route.undoRainPushBtn': 'Revertir lluvia',
  'route.undoRainModalTitle': 'Revertir movimiento por lluvia',
  'route.undoRainWarning': 'Se revertirán todas las casas que moviste a su día original.',
  'route.confirmUndoRainBtn': 'Revertir casas movidas',
  'route.quickPayTitle': 'Marcar como pagado',
  'route.markCompletedToo': 'También marcar corte como Completado',
  'route.addOnsBtn': 'Extras',
  'route.addOnsModalTitle': 'Servicios y extras del trabajo',
  'route.shareReceiptBtn': 'Enviar recibo',
  'route.receiptCopied': '¡Recibo copiado!',

  // Auto-Schedule on Client/Property Create
  'crm.autoScheduleToggle': 'Agregar automáticamente a la agenda recurrente',
  'crm.importCsvBtn': 'Importar CSV',
  'crm.needsResolutionBtn': 'Por resolver',
  'crm.csvModalTitle': 'Importar clientes y propiedades (CSV)',
  'crm.csvModalDesc':
    'Sube un archivo CSV. Las filas válidas se importan al instante; las incompletas o sin dirección verificada pasan a Por Resolver.',
  'crm.downloadTemplate': 'Descargar plantilla CSV de ejemplo',
  'crm.chooseCsvFile': 'Elegir archivo CSV',
  'crm.skipGeocodeCheck': 'Omitir verificación de dirección US Census',
  'crm.runImportBtn': 'Importar CSV',
  'crm.importResultSummary': 'Importación completada',
  'crm.resolutionTitle': 'Cola de resolución de importación',
  'crm.resolutionEmpty': '¡Todas las filas importadas están resueltas!',
  'crm.fixAndImport': 'Corregir e importar',
  'crm.dismissRow': 'Descartar',
  'crm.resolveModalTitle': 'Corregir e importar fila',

  // Ledger & Owner Dashboard
  'ledger.collectedMtd': 'Cobrado (Mes)',
  'ledger.billedMtd': 'Facturado (Mes)',
  'ledger.outstandingAr': 'Saldo por cobrar',
  'ledger.recordPaymentBtn': 'Registrar pago',
  'ledger.clientBalancesTitle': 'Saldos de clientes',
  'ledger.recentPaymentsTitle': 'Pagos recientes',
  'ledger.creditBadge': 'Crédito',
  'ledger.paidUpBadge': 'Al corriente',
  'ledger.unpaidCuts': 'cortes sin pagar',
  'ledger.smsReminderBtn': 'Enviar recordatorio',
  'ledger.paymentMethod': 'Método de pago *',
  'ledger.methodCash': 'Efectivo',
  'ledger.methodCheck': 'Cheque',
  'ledger.methodZelle': 'Zelle',
  'ledger.methodVenmo': 'Venmo',
  'ledger.methodCard': 'Tarjeta',
  'ledger.methodOther': 'Otro',
  'ledger.amountDollars': 'Monto ($) *',
  'ledger.referenceNumber': 'N.º de cheque / referencia (opcional)',
  'ledger.referencePlaceholder': 'Cheque #1042 o ref. Zelle',
  'ledger.autoAllocateFifo': 'Aplicar automáticamente a los cortes más antiguos (FIFO)',
  'ledger.notesOptional': 'Notas (opcional)',
  'ledger.savePaymentBtn': 'Guardar pago',
  'ledger.voidBtn': 'Anular',
  'ledger.voidedBadge': 'Anulado',
  'ledger.voidModalTitle': 'Anular pago (Auditoría inmutable)',
  'ledger.voidModalDesc': 'Los pagos nunca se borran. Ingresa un motivo para anularlo y reabrir el saldo.',
  'ledger.voidReasonLabel': 'Motivo de anulación *',
  'ledger.voidReasonPlaceholder': 'Error de monto / cheque rebotado…',
  'ledger.confirmVoidBtn': 'Anular pago',
  'ledger.backToLedger': 'Todos los saldos',
  'ledger.billedHistory': 'Cortes facturados',
  'ledger.paymentHistory': 'Pagos',
  'ledger.noPaymentsYet': 'Aún no hay pagos registrados.',
  'ledger.paidForLabel': 'Pago por',
  'ledger.appliedToCredit': 'Crédito a favor',

  // Per-Org Backup & Restore
  'backup.title': 'Respaldo y restauración del negocio',
  'backup.desc':
    'Descarga un archivo JSON versionado con todos los clientes, propiedades, agenda, trabajos y pagos de esta empresa (sin contraseñas ni sesiones).',
  'backup.exportBtn': 'Descargar respaldo (.json)',
  'backup.importBtn': 'Restaurar desde respaldo (.json)',
  'backup.restoredMsg': 'Respaldo restaurado correctamente.',

  // Job Type Distinction & One-Off Presets
  'jobType.lawnCare': 'Césped',
  'jobType.oneOff': 'Trabajo único',
  'jobType.extraSingular': 'Extra',
  'jobType.extraPlural': 'Extras',
  'oneOff.selectTypeLabel': 'Tipo de trabajo / servicio *',
  'oneOff.otherOption': 'Otro (escribir personalizado)',
  'oneOff.customLabel': 'Descripción personalizada *',
  'oneOff.presetOneTimeMow': 'Corte y orillado único',
  'oneOff.presetLeafCleanup': 'Limpieza y recolección de hojas',
  'oneOff.presetHedgeTrim': 'Poda de arbustos y setos',
  'oneOff.presetMulchInstall': 'Instalación de mantillo (mulch)',
  'oneOff.presetYardCleanup': 'Limpieza general de patio',
  'oneOff.presetWeedBeds': 'Deshierbe de jardines y camas',
  'oneOff.presetStormDebris': 'Limpieza de ramas / tormenta',

  // Grouped House Stop Card
  'house.housesWord': 'casas',
  'house.houseSingular': 'casa',
  'house.tasksAtHouse': 'Trabajos en esta visita',
  'house.completeAll': 'Completar todo',
  'house.payAll': 'Pagar todo',
  'house.markAllCompletedToo': 'También marcar todos los trabajos pendientes de esta casa como Completados',
  'house.oneOffCountSingular': 'Trabajo único',
  'house.oneOffCountPlural': 'Trabajos únicos',
  'house.allPaid': 'Todo pagado',

  // Google Calendar–style Reschedule & Shared Property Edit
  'route.editPropertyBtn': 'Editar casa',
  'route.rescheduleScopeLabel': 'Aplicar cambio a',
  'route.scopeThisOnly': 'Solo esta visita',
  'route.scopeThisOnlyHint':
    'Mueve solo esta parada; las próximas visitas recurrentes siguen en su día normal.',
  'route.scopeThisAndFuture': 'Esta y todas las futuras visitas',
  'route.scopeThisAndFutureHint':
    'Actualiza el horario recurrente al nuevo día y frecuencia. El historial completado y pagado no cambia.',
  'route.rescheduleFrequencyLabel': 'Frecuencia recurrente',
  'route.seriesPreviewNote':
    'Las próximas visitas sin completar se moverán a este nuevo horario; los trabajos completados no cambian.',
  'modal.recurringScheduleSection': 'Horario recurrente de corte',
  'modal.enableRecurringSchedule': 'Mantener esta propiedad en horario recurrente',
  'modal.noRecurringSchedule': 'Sin horario recurrente (solo trabajos únicos)',
  'modal.frequencyLabel': 'Frecuencia',
  'modal.scheduleConfirmTitle': 'Confirmar cambio de horario',
  'modal.scheduleConfirmBody':
    '¿Seguro que deseas cambiar el horario recurrente de esta propiedad? Las próximas visitas sin completar se moverán al nuevo día y frecuencia. El historial completado y pagado no se verá afectado.',
  'modal.scheduleConfirmBtn': 'Sí, actualizar horario',
  'modal.scheduleGoBackBtn': 'Volver',
  'modal.loadingProperty': 'Cargando detalles de la propiedad…',

  // Past-Date Guardrail & Risk Warning
  'dateGuard.unlockPastToggle': 'Editar o registrar una fecha pasada (avanzado)',
  'dateGuard.pastLockedError':
    'Las fechas pasadas están bloqueadas por defecto. Activa "Editar o registrar una fecha pasada" abajo solo si necesitas corregir un trabajo anterior.',
  'dateGuard.riskTitle': 'Advertencia de fecha pasada',
  'dateGuard.riskBody':
    'Usar una fecha pasada puede modificar registros históricos, afectar saldos o facturas del cliente, o mover el ciclo de visitas recurrentes. Continúa solo si estás registrando o corrigiendo trabajo anterior.',
  'dateGuard.riskConfirmCheckbox': 'Entiendo el riesgo — usar esta fecha pasada',
  'dateGuard.rainNoPast': 'La fecha de destino por lluvia debe ser hoy o una fecha futura.',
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
