import { EvidenceMode } from '@prisma/client';

export interface EvidencePolicy {
  photoMode: EvidenceMode;
  noteMode: EvidenceMode;
}

export interface EvidenceInput {
  hasPhoto: boolean;
  hasNote: boolean;
  /** The punch has location alerts or is remote. */
  needsReview: boolean;
}

export type EvidenceKind = 'photo' | 'note';

export interface EvidenceCheck {
  /** Required by ALWAYS and missing: reject the punch (400). */
  rejected: EvidenceKind[];
  /** Required by REQUIRED_WHEN_FLAGGED and missing: flag MISSING_EVIDENCE. */
  missing: EvidenceKind[];
}

/** Applies the branch evidence policy to a device punch. */
export function checkEvidence(
  policy: EvidencePolicy,
  input: EvidenceInput,
): EvidenceCheck {
  const result: EvidenceCheck = { rejected: [], missing: [] };
  const rules: [EvidenceKind, EvidenceMode, boolean][] = [
    ['photo', policy.photoMode, input.hasPhoto],
    ['note', policy.noteMode, input.hasNote],
  ];
  for (const [kind, mode, present] of rules) {
    if (present) continue;
    if (mode === EvidenceMode.ALWAYS) result.rejected.push(kind);
    else if (mode === EvidenceMode.REQUIRED_WHEN_FLAGGED && input.needsReview)
      result.missing.push(kind);
  }
  return result;
}
