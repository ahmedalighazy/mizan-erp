import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

export type PostingRuleSide = 'debit' | 'credit' | 'auto';

export interface PostingRuleLine {
  // A literal account code (e.g. "5101"), or "{placeholder}" resolved from
  // the posting request's payload (e.g. "{revenue_account}").
  account: string;
  side: PostingRuleSide;
  // Name of the payload field holding this line's amount.
  amount: string;
  skip_if_zero?: boolean;
}

export interface PostingRuleDefinition {
  lines: PostingRuleLine[];
  auto_reverse?: string;
  per_account?: boolean;
}

export interface PostingRulesFile {
  version: number;
  status: string;
  functional_currency: string;
  rules: Record<string, PostingRuleDefinition>;
}

// seed/posting_rules.yaml, 5 directories below this file both from src and
// from dist (apps/api/{src,dist}/modules/m18-gl/posting-rules.{ts,js}).
const DEFAULT_POSTING_RULES_FILE = path.join(__dirname, '../../../../../seed/posting_rules.yaml');

let cached: PostingRulesFile | undefined;

/**
 * Loads seed/posting_rules.yaml (D-08: the accountant edits this file, never
 * code, to change how an event maps to accounts — CLAUDE.md rule #2). Cached
 * after the first read per process; call `_resetPostingRulesCacheForTests`
 * between tests that load a different file.
 */
export function loadPostingRules(filePath: string = process.env.POSTING_RULES_FILE ?? DEFAULT_POSTING_RULES_FILE): PostingRulesFile {
  if (!cached) {
    cached = parse(readFileSync(filePath, 'utf8')) as PostingRulesFile;
  }
  return cached;
}

export function getPostingRule(event: string, filePath?: string): PostingRuleDefinition | undefined {
  return loadPostingRules(filePath).rules[event];
}

export function _resetPostingRulesCacheForTests(): void {
  cached = undefined;
}
