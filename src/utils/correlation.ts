import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

/**
 * Domain types for the taskmaster-mcp server
 */
export enum Domain {
    WEBHOOK = 'webhook',
    MCP_TOOL = 'mcp-tool',
    BUILD_METRICS = 'build-metrics',
    OAUTH = 'oauth',
    ADMIN = 'admin',
    UNKNOWN = 'unknown'
}

/**
 * Correlation context that is propagated through async operations
 */
export interface CorrelationContext {
    /** Unique identifier for this request/operation */
    correlationId: string;
    /** Domain/category of the operation */
    domain: Domain;
    /** Timestamp when the operation started */
    startTime: number;
    /** Additional metadata specific to the operation */
    metadata?: Record<string, unknown>;
}

/**
 * AsyncLocalStorage instance for storing correlation context
 * This allows automatic propagation of context through async operations
 */
const correlationStorage = new AsyncLocalStorage<CorrelationContext>();

/**
 * Generate a correlation ID with domain prefix
 * Format: {domain}-{shortUUID}
 * Example: webhook-a1b2c3d4
 */
function generateCorrelationId(domain: Domain): string {
    const uuid = randomUUID();
    const shortId = uuid.split('-')[0];
    return `${domain}-${shortId}`;
}

/**
 * Get the current correlation context
 * Returns undefined if not running within a correlation context
 */
export function getCorrelationContext(): CorrelationContext | undefined {
    return correlationStorage.getStore();
}

/**
 * Run a function within a correlation context
 * All async operations within the function will have access to the context
 */
export function runWithCorrelation<T>(
    context: CorrelationContext,
    fn: () => T
): T {
    return correlationStorage.run(context, fn);
}

/**
 * Create a new correlation context
 */
export function createCorrelationContext(
    domain: Domain,
    metadata?: Record<string, unknown>
): CorrelationContext {
    return {
        correlationId: generateCorrelationId(domain),
        domain,
        startTime: Date.now(),
        metadata
    };
}
