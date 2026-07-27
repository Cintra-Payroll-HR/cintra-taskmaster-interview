import { Request, Response, NextFunction } from 'express';
import { Domain, createCorrelationContext, runWithCorrelation, getCorrelationContext } from '../utils/correlation';
import { logger } from '../utils/logger';

/**
 * Determine the domain based on the request path
 */
function determineDomain(path: string): Domain {
    if (path.startsWith('/webhooks/')) {
        return Domain.WEBHOOK;
    }
    if (path.startsWith('/mcp')) {
        return Domain.MCP_TOOL;
    }
    if (path.startsWith('/api/build-metrics')) {
        return Domain.BUILD_METRICS;
    }
    if (path.startsWith('/auth/')) {
        return Domain.OAUTH;
    }
    if (path.startsWith('/admin/')) {
        return Domain.ADMIN;
    }
    return Domain.UNKNOWN;
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
    const domain = determineDomain(req.path);

    const context = createCorrelationContext(domain, {
        method: req.method,
        path: req.path,
        ip: req.ip || req.socket.remoteAddress
    });
    
    res.setHeader('x-correlation-id', context.correlationId);

    logger.info('Request started', {
        method: req.method,
        path: req.path,
        userAgent: req.get('user-agent')
    });
    
    runWithCorrelation(context, () => {
        const startTime = context.startTime;

        const originalEnd = res.end;
        res.end = function(this: Response, ...args: unknown[]): Response {
            const duration = Date.now() - startTime;
            
            const finalContext = getCorrelationContext();

            logger.info('Request completed', {
                method: req.method,
                path: req.path,
                statusCode: res.statusCode,
                durationMs: duration,
                correlationId: finalContext?.correlationId
            });
            
            // Call original end - cast to any to work around Express typing issues
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (originalEnd as any).apply(this, args);
        };
        
        next();
    });
}
