import type {
  EvidenceAssetClassification,
  EvidenceAssetType,
  EvidenceProviderId,
  ProviderAvailabilityStatus,
  StoryLead,
  StoryLeadSourceType
} from "@dark-archive/shared";

export interface AssetCandidate {
  provider: Exclude<EvidenceProviderId, "openai" | "local" | "national-archives" | "chronicling-america"> | "met-museum";
  title: string;
  remoteUrl?: string;
  thumbnailUrl?: string;
  sourcePageUrl: string;
  license: string;
  rightsSummary?: string;
  attribution?: string;
  query: string;
  searchText?: string;
  providerRecordId?: string;
  assetType?: EvidenceAssetType;
  evidenceClassification?: EvidenceAssetClassification;
  providerPriority?: number;
  year?: string;
  usableAsVisual?: boolean;
  rightsCleared?: boolean;
  actualCaseScore?: number;
  relevanceScore?: number;
  notes?: string[];
}

export interface LeadSourceCandidate extends AssetCandidate {
  leadSourceType: StoryLeadSourceType;
  narrativeText?: string;
  narrativeSentenceCount?: number;
  mediaOnly?: boolean;
  summaryBuiltFrom?: string[];
}

export interface ProviderSearchContext {
  lead: StoryLead;
  storyTitle: string;
  location?: string;
  era?: string;
  tags?: string[];
  sourceHints?: string[];
}

export interface SourceProvider {
  readonly id: AssetCandidate["provider"];
  isEnabled(): boolean;
  getAvailability(): ProviderAvailabilityStatus;
  search(query: string, limit: number, context?: ProviderSearchContext): Promise<AssetCandidate[]>;
}
