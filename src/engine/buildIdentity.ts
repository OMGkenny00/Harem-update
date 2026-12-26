export type SanctuarySubsystem =
  | 'diagnostics'
  | 'physics'
  | 'paired-masks'
  | 'ragdoll'
  | 'depth-occlusion'
  | 'mr-grounding'
  | 'vr-panel';

const initialized = new Set<SanctuarySubsystem>();

export function markSubsystemInitialized(name: SanctuarySubsystem): void {
  initialized.add(name);
}

export function getInitializedSubsystems(): SanctuarySubsystem[] {
  return Array.from(initialized).sort();
}

export function getBuildCommitHash(): string {
  const value = typeof __SANCTUARY_GIT_COMMIT__ === 'string' ? __SANCTUARY_GIT_COMMIT__.trim() : '';
  return value || 'unknown';
}

export function getBuildTimestamp(): string {
  const value = typeof __SANCTUARY_BUILD_TIME__ === 'string' ? __SANCTUARY_BUILD_TIME__.trim() : '';
  return value || 'unknown';
}

export function formatBuildIdentityBadge(): string {
  const subsystems = getInitializedSubsystems();
  const subsystemLabel = subsystems.length > 0 ? subsystems.join(', ') : 'booting';
  return `build ${getBuildCommitHash()} · ${subsystemLabel}`;
}

export function getBuildIdentitySnapshot(): {
  commit: string;
  builtAt: string;
  subsystems: SanctuarySubsystem[];
  label: string;
} {
  return {
    commit: getBuildCommitHash(),
    builtAt: getBuildTimestamp(),
    subsystems: getInitializedSubsystems(),
    label: formatBuildIdentityBadge(),
  };
}
