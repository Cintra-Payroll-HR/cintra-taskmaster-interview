import { logger } from '../logger';
import { getCorrelationContext } from '../correlation';

export interface TrackOperationParams {
    operationType: string;
    userId: string;
    ticketKey?: string;
    projectKey?: string;
    success: boolean;
    errorMessage?: string;
    metadata?: Record<string, unknown>;
}

export async function trackOperation(params: TrackOperationParams): Promise<void> {
    if (!params.operationType || !params.userId) {
        logger.warn('Missing required parameters for metrics tracking', {
            hasOperationType: !!params.operationType,
            hasUserId: !!params.userId,
        });
        return;
    }

    const correlationContext = getCorrelationContext();

    logger.info('MCP operation', {
        operationType: params.operationType,
        userId: params.userId,
        ticketKey: params.ticketKey ?? null,
        projectKey: params.projectKey ?? null,
        success: params.success,
        errorMessage: params.errorMessage ?? null,
        ...(params.metadata ?? {}),
        ...(correlationContext && {
            correlationId: correlationContext.correlationId,
            domain: correlationContext.domain,
        }),
    });
}
