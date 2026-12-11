import { GUION_ITEMS, type GuionItem } from "../data/guionData";
import { PLAY } from "../data/playConfig";

export interface GuionRoleInfo {
  id: string;
  displayName: string;
  shortName: string;
  speakerTags: string[];
  stageKeywords: string[];
  dialogueCount: number;
  stageMentionCount: number;
  isMimeOnly: boolean;
  preferMaleVoice: boolean;
}

export const DEFAULT_ROLE_ID = PLAY.defaultRoleId;

function stripAccentsLower(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface RawRoleSpec {
  id: string;
  displayName: string;
  shortName: string;
  speakerTags: string[];
  stageKeywords: string[];
  isMimeOnly?: boolean;
  preferMaleVoice: boolean;
}

const RAW_ROLE_SPECS: ReadonlyArray<RawRoleSpec> = PLAY.roles;


function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const KEYWORD_REGEX_MAP = new Map<string, RegExp[]>();
for (const spec of RAW_ROLE_SPECS) {
  KEYWORD_REGEX_MAP.set(
    spec.id,
    spec.stageKeywords.map((kw) => new RegExp(`(?:^|[^a-z0-9])${escapeRegex(kw)}(?:$|[^a-z0-9])`))
  );
}

const SPEAKER_TAG_MAP = new Map<string, Set<string>>();
for (const spec of RAW_ROLE_SPECS) {
  SPEAKER_TAG_MAP.set(spec.id, new Set(spec.speakerTags));
}

export function doesSpeakerMatchRole(
  speaker: string | undefined,
  roleId: string = DEFAULT_ROLE_ID
): boolean {
  if (!speaker) return false;
  const normalizedRole = SPEAKER_TAG_MAP.has(roleId) ? roleId : DEFAULT_ROLE_ID;
  const tagSet = SPEAKER_TAG_MAP.get(normalizedRole);
  return Boolean(tagSet && tagSet.has(speaker));
}

export function doesStageTextMentionRole(
  text: string | undefined,
  roleId: string = DEFAULT_ROLE_ID
): boolean {
  if (!text) return false;
  const normalizedRole = KEYWORD_REGEX_MAP.has(roleId) ? roleId : DEFAULT_ROLE_ID;
  const patterns = KEYWORD_REGEX_MAP.get(normalizedRole);
  if (!patterns || patterns.length === 0) return false;
  const norm = stripAccentsLower(text);
  for (let i = 0; i < patterns.length; i++) {
    if (patterns[i].test(norm)) return true;
  }
  return false;
}

export function doesItemInvolveRole(
  item: GuionItem | null | undefined,
  roleId: string = DEFAULT_ROLE_ID
): boolean {
  if (!item) return false;
  if (item.type === 'dialogue' || item.type === 'poem') {
    return doesSpeakerMatchRole(item.speaker, roleId);
  }
  if (item.type === 'stage') {
    return doesStageTextMentionRole(item.text, roleId);
  }
  return false;
}

export function shouldMuteSegmentForRole(
  seg: { itemType: string; speaker: string; guionIdx?: number } | null | undefined,
  roleId: string = DEFAULT_ROLE_ID
): boolean {
  if (!seg || seg.itemType === 'stage') return false;
  return doesSpeakerMatchRole(seg.speaker, roleId);
}

export const GUION_ROLES: ReadonlyArray<GuionRoleInfo> = RAW_ROLE_SPECS.map((spec) => {
  let dialogueCount = 0;
  let stageMentionCount = 0;
  for (let i = 0; i < GUION_ITEMS.length; i++) {
    const it = GUION_ITEMS[i];
    if ((it.type === 'dialogue' || it.type === 'poem') && doesSpeakerMatchRole(it.speaker, spec.id)) {
      dialogueCount++;
    } else if (it.type === 'stage' && doesStageTextMentionRole(it.text, spec.id)) {
      stageMentionCount++;
    }
  }
  return {
    id: spec.id,
    displayName: spec.displayName,
    shortName: spec.shortName,
    speakerTags: [...spec.speakerTags],
    stageKeywords: [...spec.stageKeywords],
    dialogueCount,
    stageMentionCount,
    isMimeOnly: Boolean(spec.isMimeOnly),
    preferMaleVoice: spec.preferMaleVoice,
  };
});

const ROLE_BY_ID = new Map<string, GuionRoleInfo>(GUION_ROLES.map((r) => [r.id, r]));

export function getRoleInfo(roleId: string | null | undefined): GuionRoleInfo {
  if (roleId && ROLE_BY_ID.has(roleId)) {
    return ROLE_BY_ID.get(roleId)!;
  }
  return ROLE_BY_ID.get(DEFAULT_ROLE_ID)!;
}
