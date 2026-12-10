import type { Candidate } from "../extract/claims";

export interface ExtractInput {
  url: string;
  title: string | null;
  pageText: string;
  topicTitle: string;
}

export type ExtractorName = "anthropic" | "openai-compatible" | "rules";

export interface ClaimExtractor {
  readonly name: ExtractorName;
  extract(input: ExtractInput): Promise<Candidate[]>;
}
