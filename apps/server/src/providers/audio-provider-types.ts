import type { MusicMoodId, ProviderAvailabilityStatus } from "@dark-archive/shared";

export type AudioProviderId = "wikimedia-commons" | "openverse" | "freesound" | "internet-archive";

export interface AudioSearchContext {
  role: "music" | "ambience" | "cue";
  mood?: MusicMoodId;
  cueLabel?: string;
  tags?: string[];
}

export interface AudioCandidate {
  provider: AudioProviderId;
  title: string;
  remoteUrl: string;
  sourcePageUrl: string;
  license: string;
  attribution?: string;
  query: string;
  searchText?: string;
  mime?: string;
  providerRecordId?: string;
  durationSeconds?: number;
  tags?: string[];
}

export interface RemoteAudioProvider {
  readonly id: AudioProviderId;
  isEnabled(): boolean;
  getAvailability(): ProviderAvailabilityStatus;
  search(query: string, limit: number, context?: AudioSearchContext): Promise<AudioCandidate[]>;
}
