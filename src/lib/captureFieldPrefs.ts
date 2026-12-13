export type CaptureFieldKey =
  | 'sticker_upload'
  | 'patient_id_number'
  | 'patient_dob'
  | 'patient_cellphone'
  | 'postal_address'
  | 'main_member_name'
  | 'medical_aid_name'
  | 'medical_aid_option'
  | 'medical_aid_number'
  | 'dependent_code'
  | 'authorisation_number'
  | 'facility_name'
  | 'referring_surgeon'
  | 'surgeon_practice_no'
  | 'referring_doctor'
  | 'procedure_performed'
  | 'theatre_sister'
  | 'cell_saver_volumes'
  | 'hepsaline'
  | 'consumables'
  | 'infusion_filters'
  | 'blood_bank_units'
  | 'clinical_notes';

export type CaptureFieldVisibilityMap = Record<CaptureFieldKey, boolean>;

export interface CaptureFieldDefinition {
  key: CaptureFieldKey;
  label: string;
  description: string;
  section: 'PATIENT_SCHEME' | 'HOSPITAL_REFERRAL' | 'PERFUSION_CLINICAL';
  defaultVisible: boolean;
}

export interface PracticeProfileSettings {
  full_name: string;
  practice_name: string;
  practice_number: string;
  cellphone: string;
  default_facility: string;
  capture_field_prefs: CaptureFieldVisibilityMap;
}

export const CAPTURE_FIELD_DEFINITIONS: CaptureFieldDefinition[] = [
  // Section 1: Patient & Medical Aid Scheme
  {
    key: 'sticker_upload',
    label: 'Hospital Sticker Photo & AI OCR',
    description: 'Camera / gallery sticker scan with automatic field extraction',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'patient_id_number',
    label: 'Patient SA ID Number',
    description: '13-digit South African identity number',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'patient_dob',
    label: 'Patient Date of Birth',
    description: 'DOB field (auto-derived from SA ID or sticker)',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'patient_cellphone',
    label: 'Patient Cellphone',
    description: 'Contact number for account queries or SMS statements',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'postal_address',
    label: 'Postal / Street Address',
    description: 'Patient residential or postal billing address',
    section: 'PATIENT_SCHEME',
    defaultVisible: false,
  },
  {
    key: 'main_member_name',
    label: 'Main Medical Aid Member',
    description: 'Principal member name when patient is a dependant',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'medical_aid_name',
    label: 'Medical Aid Scheme',
    description: 'Discovery, Bonitas, GEMS, Momentum, Medihelp, etc.',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'medical_aid_option',
    label: 'Medical Aid Plan / Option',
    description: 'Benefit option (e.g. Classic Saver, Executive)',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'medical_aid_number',
    label: 'Medical Aid Membership Number',
    description: 'Scheme membership number',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'dependent_code',
    label: 'Dependant Code',
    description: '2-digit beneficiary code (00, 01, 02)',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },
  {
    key: 'authorisation_number',
    label: 'Pre-Authorisation Number',
    description: 'Hospital or scheme clinical auth reference',
    section: 'PATIENT_SCHEME',
    defaultVisible: true,
  },

  // Section 2: Hospital & Referral
  {
    key: 'facility_name',
    label: 'Hospital / Facility Name',
    description: 'Theatre or clinic venue where procedure took place',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: true,
  },
  {
    key: 'referring_surgeon',
    label: 'Referring / Operating Surgeon',
    description: 'Primary surgeon or specialist name',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: true,
  },
  {
    key: 'surgeon_practice_no',
    label: 'Surgeon BHF Practice Number',
    description: '7-digit BHF practice number of referring specialist',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: true,
  },
  {
    key: 'referring_doctor',
    label: 'Secondary / Referring Doctor',
    description: 'Additional referring physician if different from surgeon',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: false,
  },
  {
    key: 'procedure_performed',
    label: 'Surgical / Clinical Procedure Summary',
    description: 'Free-text operation name (e.g. CABG x3, AVR, EVAR)',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: true,
  },
  {
    key: 'theatre_sister',
    label: 'Theatre / Scrub Sister',
    description: 'Assisting theatre sister name for hospital audit trail',
    section: 'HOSPITAL_REFERRAL',
    defaultVisible: false,
  },

  // Section 3: Perfusion, Cell-Saver & Consumables
  {
    key: 'cell_saver_volumes',
    label: 'Blood Loss & Cell-Saved Volumes',
    description: 'Blood loss (ml), cell-saved volume (ml), and Hct %',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: true,
  },
  {
    key: 'hepsaline',
    label: 'Hepsaline 1L Strength & Qty',
    description: 'Heparinised saline concentration (40 000 / 30 000 / 25 000 IU)',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: true,
  },
  {
    key: 'consumables',
    label: 'Theatre Consumables & Expiry',
    description: 'Disposables, bowls, reservoirs, and batch expiry dates',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: true,
  },
  {
    key: 'infusion_filters',
    label: 'Infusion / Blood Filters',
    description: 'Leukocyte / microaggregate filter types and quantities',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: false,
  },
  {
    key: 'blood_bank_units',
    label: 'Washed Blood Bank Units',
    description: 'Blood group and unit numbers for washed donor units',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: false,
  },
  {
    key: 'clinical_notes',
    label: 'Clinical & Motivation Notes',
    description: 'Additional billing motivation or PMB notes for the bureau',
    section: 'PERFUSION_CLINICAL',
    defaultVisible: true,
  },
];

export const DEFAULT_CAPTURE_FIELD_PREFS: CaptureFieldVisibilityMap =
  CAPTURE_FIELD_DEFINITIONS.reduce((acc, item) => {
    acc[item.key] = item.defaultVisible;
    return acc;
  }, {} as CaptureFieldVisibilityMap);

export const FIELD_VISIBILITY_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  prefs: CaptureFieldVisibilityMap;
}> = [
  {
    id: 'FULL_SHEET',
    label: 'Full Perfusion & Clinical Sheet',
    description: 'Shows all patient, scheme, cell-saver, consumables, and blood bank fields',
    prefs: CAPTURE_FIELD_DEFINITIONS.reduce((acc, item) => {
      acc[item.key] = true;
      return acc;
    }, {} as CaptureFieldVisibilityMap),
  },
  {
    id: 'STANDARD_THEATRE',
    label: 'Standard Theatre (Non-Perfusion)',
    description: 'Ideal for Cath Lab, Neuro, Pulmonology & ICU — hides cell-saver & disposables',
    prefs: {
      sticker_upload: true,
      patient_id_number: true,
      patient_dob: true,
      patient_cellphone: true,
      postal_address: false,
      main_member_name: true,
      medical_aid_name: true,
      medical_aid_option: true,
      medical_aid_number: true,
      dependent_code: true,
      authorisation_number: true,
      facility_name: true,
      referring_surgeon: true,
      surgeon_practice_no: true,
      referring_doctor: false,
      procedure_performed: true,
      theatre_sister: false,
      cell_saver_volumes: false,
      hepsaline: false,
      consumables: false,
      infusion_filters: false,
      blood_bank_units: false,
      clinical_notes: true,
    },
  },
  {
    id: 'FAST_STICKER_ONLY',
    label: 'Fast Sticker-Only Capture',
    description: 'Minimal bedside capture: relies on sticker photo, ICD-10 & 075 tariffs',
    prefs: {
      sticker_upload: true,
      patient_id_number: false,
      patient_dob: false,
      patient_cellphone: false,
      postal_address: false,
      main_member_name: false,
      medical_aid_name: true,
      medical_aid_option: false,
      medical_aid_number: true,
      dependent_code: true,
      authorisation_number: true,
      facility_name: true,
      referring_surgeon: true,
      surgeon_practice_no: false,
      referring_doctor: false,
      procedure_performed: false,
      theatre_sister: false,
      cell_saver_volumes: false,
      hepsaline: false,
      consumables: false,
      infusion_filters: false,
      blood_bank_units: false,
      clinical_notes: true,
    },
  },
];

export function mergeCaptureFieldPrefs(
  raw: unknown
): CaptureFieldVisibilityMap {
  const merged: CaptureFieldVisibilityMap = { ...DEFAULT_CAPTURE_FIELD_PREFS };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    for (const def of CAPTURE_FIELD_DEFINITIONS) {
      if (typeof obj[def.key] === 'boolean') {
        merged[def.key] = obj[def.key] as boolean;
      }
    }
  }
  return merged;
}

export function isCaptureFieldVisible(
  prefs: CaptureFieldVisibilityMap | null | undefined,
  key: CaptureFieldKey
): boolean {
  if (!prefs) return DEFAULT_CAPTURE_FIELD_PREFS[key];
  return prefs[key] ?? DEFAULT_CAPTURE_FIELD_PREFS[key];
}

export const PRACTICE_SETTINGS_CACHE_KEY = 'clintechbills_practice_settings_v1';

export function readCachedPracticeSettings(): PracticeProfileSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PRACTICE_SETTINGS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PracticeProfileSettings>;
    return {
      full_name: String(parsed.full_name || ''),
      practice_name: String(parsed.practice_name || ''),
      practice_number: String(parsed.practice_number || ''),
      cellphone: String(parsed.cellphone || ''),
      default_facility: String(parsed.default_facility || ''),
      capture_field_prefs: mergeCaptureFieldPrefs(parsed.capture_field_prefs),
    };
  } catch {
    return null;
  }
}

export function writeCachedPracticeSettings(settings: PracticeProfileSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PRACTICE_SETTINGS_CACHE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues
  }
}