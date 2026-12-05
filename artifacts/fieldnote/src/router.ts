import type { RouteDecision } from './types';
import { estimateTokens } from './types';

const LOCAL_RULE =
  /\b(rewrite|rephrase|summari[sz]e|translate|save (?:a )?note|note that|remind me|reminder|calendar|upcoming events|remember|forget|what did i ask you to remember|what do you remember)\b/i;
const CLOUD_RULE =
  /\b(search (?:the )?web|look (?:it )?up online|browse the web|ask the cloud|latest|right now|live data|weather|stock (?:price|market)|exchange rate|breaking news|codebase|repository|repo)\b/i;

export function hardRoute(message: string, forceLocal: boolean): RouteDecision | null {
  const text = message.trim();
  if (!text) return null;
  if (forceLocal) {
    return { route: 'local', reason: 'Force local is on', confidence: 1 };
  }
  if (CLOUD_RULE.test(text)) {
    const reason = /\b(search (?:the )?web|browse|online)\b/i.test(text)
      ? 'Needs fresh web information'
      : /\b(codebase|repository|repo)\b/i.test(text)
        ? 'Needs codebase access'
        : /\b(ask the cloud)\b/i.test(text)
          ? 'You asked to use the cloud'
          : 'Needs current information';
    return { route: 'cloud', reason, confidence: 1 };
  }
  if (LOCAL_RULE.test(text) && estimateTokens(text) <= 1500) {
    return { route: 'local', reason: 'A private, single-step task', confidence: 1 };
  }
  const steps = (text.match(/\b(?:then|after that|next)\b/gi) ?? []).length + 1;
  if (steps > 3) {
    return { route: 'cloud', reason: 'Needs more than three steps', confidence: 1 };
  }
  if (/\b(summary|summarize|summarise)\b/i.test(text) && estimateTokens(text) <= 1500) {
    return { route: 'local', reason: 'Short summary', confidence: 1 };
  }
  return null;
}

export function mockRouterJson(message: string): string {
  const short = message.trim().split(/\s+/).length <= 35;
  const result: RouteDecision = short
    ? { route: 'local', reason: 'The local preview can handle this', confidence: 0.72 }
    : { route: 'cloud', reason: 'The local preview is not confident enough', confidence: 0.48 };
  return JSON.stringify(result);
}

export function parseRouteDecision(raw: string): RouteDecision {
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('route' in parsed) ||
    !('reason' in parsed) ||
    !('confidence' in parsed)
  ) {
    throw new Error('The router returned invalid JSON.');
  }
  const candidate = parsed as { route: unknown; reason: unknown; confidence: unknown };
  if (
    (candidate.route !== 'local' && candidate.route !== 'cloud') ||
    typeof candidate.reason !== 'string' ||
    typeof candidate.confidence !== 'number' ||
    candidate.confidence < 0 ||
    candidate.confidence > 1
  ) {
    throw new Error('The router returned a route outside its contract.');
  }
  if (candidate.confidence < 0.6) {
    return {
      route: 'cloud',
      reason: candidate.reason || 'Local confidence is below 0.6',
      confidence: candidate.confidence,
    };
  }
  return {
    route: candidate.route,
    reason: candidate.reason,
    confidence: candidate.confidence,
  };
}