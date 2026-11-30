/** Kinds of sensitive data Privacy Shield understands. */
export type EntityType =
  | 'PERSON'
  | 'EMAIL'
  | 'PHONE'
  | 'ADDRESS'
  | 'ORG'
  | 'LOCATION'
  | 'CARD'
  | 'SSN'
  | 'IBAN'
  | 'IP'
  | 'SECRET'
  | 'ACCOUNT_ID'
  | 'HEALTH'
  | 'DATE_OF_BIRTH'
  | 'CUSTOM';

/** Where a detection came from. */
export type DetectionSource = 'pattern' | 'policy' | 'ai';

export interface Entity {
  start: number;
  end: number;
  text: string;
  type: EntityType;
  source: DetectionSource;
}

/** Where a model call actually ran. Mirrors Firebase AI Logic's InferenceSource. */
export type RunLocation = 'on_device' | 'in_cloud' | 'local_rules';

export interface LedgerEntry {
  id: number;
  at: number;
  step: string;
  ranOn: RunLocation;
  detail: string;
  /** Exactly what left the device, if anything. */
  sentToCloud?: string;
}

export interface ShieldResult {
  original: string;
  redacted: string;
  entities: Entity[];
  vault: Record<string, string>;
  aiScan: 'on_device' | 'skipped_unavailable' | 'skipped_disabled' | 'failed';
}

export const ENTITY_LABELS: Record<EntityType, string> = {
  PERSON: 'Person',
  EMAIL: 'Email',
  PHONE: 'Phone',
  ADDRESS: 'Address',
  ORG: 'Organization',
  LOCATION: 'Location',
  CARD: 'Card number',
  SSN: 'Gov. ID',
  IBAN: 'Bank account',
  IP: 'IP address',
  SECRET: 'Secret / API key',
  ACCOUNT_ID: 'Account / record ID',
  HEALTH: 'Health info',
  DATE_OF_BIRTH: 'Date of birth',
  CUSTOM: 'Policy term',
};
